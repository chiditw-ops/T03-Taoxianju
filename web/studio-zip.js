window.TXArchive = function archive(items){
    const parts=[],directory=[],table=new Uint32Array(256);
    for(let i=0;i<256;i++){
      let v=i;
      for(let j=0;j<8;j++)v=v&1?(v>>>1)^0xedb88320:v>>>1;
      table[i]=v>>>0;
    }
    const now = new Date();
    const date=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
    const time=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
    const header=values=>{
      const bytes=new Uint8Array(values.reduce((n,p)=>n+(Array.isArray(p)?4:2),0));
      const view=new DataView(bytes.buffer);
      let i=0;
      for(const v of values){
        if(Array.isArray(v)){view.setUint32(i,v[0],true);i+=4;}
        else{view.setUint16(i,v,true);i+=2;}
      }
      return bytes;
    };
    let pos=0,dirSize=0;
    const encoder = new TextEncoder();
    for (const [path,data] of items){
      const name=encoder.encode(path);
      let crc=0xffffffff;
      for(const c of data)crc=(crc>>>8)^table[(crc^c)&255];
      const meta=[20,0x0800,0,time,date,[(crc^0xffffffff)>>>0],[data.length],[data.length],name.length,0];
      const local=header([[0x04034b50],...meta]);
      const central=header([[0x02014b50],20,...meta,0,0,0,[0],[pos]]);
      parts.push(local,name,data);directory.push(central,name);
      pos+=local.length+name.length+data.length;dirSize+=central.length+name.length;
    }
    const end=header([[0x06054b50],0,0,items.length,items.length,[dirSize],[pos],0]);
    return new Blob([...parts,...directory,end],{type:'application/zip'});
  };
