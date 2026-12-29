/** File-only archive source; no RPC client is implemented in this prototype. */
import {readFileSync,statSync} from 'node:fs';
export function readJsonBounded(path,maxBytes=32*1024*1024) {
 const s=statSync(path);if(!s.isFile()||s.size>maxBytes)throw new Error('Invalid archive file size');
 return JSON.parse(readFileSync(path,'utf8'));
}
export class ArchiveSource {
 constructor(archive){
  if(archive?.fixture!==true||!Array.isArray(archive.blocks))throw new Error('Explicit synthetic archive required');
  this.url=archive.sourceUrl;this.archive=archive;this.blocks=new Map();
  for(const b of archive.blocks){if(this.blocks.has(b.height))throw new Error('Duplicate archive block');this.blocks.set(b.height,b);}
 }
 async tip(){return structuredClone(this.archive.tip)}
 async block(height){const b=this.blocks.get(height);if(!b)throw new Error('Archive block unavailable');return structuredClone(b)}
 async orderbooks(height){const b=this.archive.books;if(!b||b.height!==height)throw new Error('Archive orderbook unavailable');return structuredClone(b)}
}
