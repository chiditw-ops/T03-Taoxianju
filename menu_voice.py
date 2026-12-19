"""Public menu dictation. Decode bounded, mono PCM entirely in memory."""
import base64
import binascii
import collections
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time

MAX_SECONDS = 12
MAX_BYTES = 16000 * 2 * MAX_SECONDS
MAX_CHARS = 110
_WORKER = threading.BoundedSemaphore(1)
_LOCK = threading.Lock()
_REQUESTS = collections.OrderedDict()
_RETRY = '没听清，请靠近麦克风重说，或用键盘输入。'
_OFFLINE = '门店听写暂不可用，请用输入法语音或直接打字。'


def _allow(address):
    """Bound both concurrent CPU demand and per-address requests."""
    now = time.monotonic()
    with _LOCK:
        recent = [t for t in _REQUESTS.pop(address, ()) if now - t < 60]
        _REQUESTS[address] = recent
        if len(_REQUESTS) > 1024:
            _REQUESTS.popitem(last=False)
        if len(recent) >= 8:
            raise ValueError('提问太频繁，请稍后再试或用键盘输入。')
        recent.append(now)


def _validate(text):
    if not isinstance(text, str) or not re.search(r'[\w\u3400-\u9fff]', text):
        raise ValueError(_RETRY)
    value = ' '.join(text.split())
    if len(value) > MAX_CHARS:
        raise ValueError('这句话太长了，请分开提问。')
    return value


def _run(paths, pcm):
    exe, model = paths
    # User audio never enters a file, log, shell command, or cloud speech service.
    try:
        result = subprocess.run(
            [exe, '-I', str(Path(__file__).resolve()), '--transcribe', model],
            input=pcm, capture_output=True, check=True, timeout=42,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
            env=dict(os.environ, HF_HUB_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1'))
        text = json.loads(result.stdout.decode('utf-8-sig'))
    except (OSError, subprocess.SubprocessError, UnicodeError, json.JSONDecodeError):
        raise ValueError(_OFFLINE) from None
    return _validate(text)


def handle(body, address):
    from ledger import audio_paths
    if body == {'check': True} and body['check'] is True:
        return {'ready': bool(audio_paths())}
    data = body.get('pcm') if isinstance(body, dict) else None
    if not isinstance(data, str) or not 1 <= len(data) <= MAX_BYTES * 4 // 3:
        raise ValueError('请录制 1 至 12 秒的语音。')
    try:
        pcm = base64.b64decode(data, validate=True)
    except (ValueError, binascii.Error):
        raise ValueError('音频格式有误，请重新录音。') from None
    if len(pcm) % 2 or not 12800 <= len(pcm) <= MAX_BYTES:
        raise ValueError('语音太短或太长，请录制 1 至 12 秒。')
    # Check amplitude before loading a model, including for non-browser clients.
    if not any(1 <= v <= 254 for v in pcm[1::2]):
        raise ValueError(_RETRY)
    paths = audio_paths()
    if not paths:
        raise ValueError(_OFFLINE)
    if not _WORKER.acquire(blocking=False):
        raise ValueError('门店正在听写，请稍后再试或用键盘输入。')
    try:
        _allow(address)
        return {'text': _run(paths, pcm)}
    finally:
        _WORKER.release()


def _decode(path):
    from faster_whisper import WhisperModel
    import numpy as np
    audio = np.frombuffer(sys.stdin.buffer.read(MAX_BYTES), dtype='<i2').astype(np.float32) / 32768.
    if np.count_nonzero(np.abs(audio) > .008) < 160:
        return ''
    model = WhisperModel(path, device='cpu', compute_type='int8', cpu_threads=3, local_files_only=True)
    segments, _ = model.transcribe(
        audio, language='zh', beam_size=3, condition_on_previous_text=False, temperature=0.0,
        initial_prompt='顾客正在用普通话询问菜单、预算、口味和价格。')
    # Do not omit uncertain sections, e.g. a negation or allergy.
    parts = list(segments)
    if any(p.no_speech_prob > .82 or p.avg_logprob < -1.12 for p in parts):
        return ''
    return ''.join(p.text for p in parts).strip()


if __name__ == '__main__' and len(sys.argv) == 3 and sys.argv[1] == '--transcribe':
    sys.stdout.buffer.write(json.dumps(_decode(sys.argv[2])).encode('utf-8'))
