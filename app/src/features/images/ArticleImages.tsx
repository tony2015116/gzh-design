import {useMemo,useState} from 'react';
import {CloudUpload,Download,Image,Images,Link,RefreshCw} from 'lucide-react';
import {addItems,changeGallery,kindOf,loadGallery} from '../gallery/galleryStore';
import {uploadImageBlob} from '../../services/imageUpload';
import {removePendingImages} from '../../services/articleImageStore';
import {isEmbeddedImage,uploadEmbeddedImages,uploadLocalImages} from './uploadEmbedded';
import {getLocalImagesBridge,isLocalImage,localImageName,readLocalImage,saveLocalImage,useLocalImageUrl} from './localImages';
import {prepareLocalOriginal} from '../../services/imagePrepare';
import {loadLocalCompress} from '../../services/imageStoreMode';
import {loadHostedLinks,replaceUrlRefs} from '../../services/hostedLinks';
import {getWechatBridge} from '../../services/wechatDraft';
import {downloadImagesToLocal} from './downloadToLocal';
import {prepareImage} from '../../services/imagePrepare';
import {Modal} from '../../components/ui/WorkspaceModal';
import {findArticleImages,replaceArticleImage,type ArticleImage} from './imageReferences';
import {safeImageUrl} from '../../core/safeHtml';
import './article-images.css';

/** 正文里的网络图片可以收进图库（地址原样保存，不再上传） */
function saveToGallery(image:ArticleImage):string{
 if(loadGallery().some(item=>item.url===image.src))return '已经在图库里了';
 try{changeGallery(items=>addItems(items,[{url:image.src,name:image.alt||'图片',kind:kindOf(image.src)}]).items);return '已收进图库';}
 catch(e){return e instanceof Error?e.message:'没收进图库';}
}
function ImageItem({image,onEdit,hosted,onDownload,busy}:{image:ArticleImage;onEdit:()=>void;hosted:boolean;onDownload?:()=>void;busy:boolean}){
 const [status,setStatus]=useState<'loading'|'loaded'|'failed'>('loading'),[retry,setRetry]=useState(0),[saved,setSaved]=useState('');
 const web=/^https?:\/\//i.test(image.src),inFolder=isLocalImage(image.src),shown=useLocalImageUrl(image.src);
 const src=safeImageUrl(shown),local=!inFolder&&(()=>{try{const url=new URL(src,location.href);return url.hostname==='localhost'||url.hostname==='127.0.0.1'||url.protocol==='blob:'||url.protocol==='data:';}catch{return true;}})();
 return <article className="article-image-item"><div className="article-image-thumb">{src?<img key={retry} src={src} alt={image.alt||'正文图片'} onLoad={()=>setStatus('loaded')} onError={()=>setStatus('failed')}/>:<Image size={23}/>}</div><div className="article-image-info"><strong>{image.alt||'未命名图片'}</strong><span className={'article-image-state '+(!src||status==='failed'?'is-failed':'')}>{!src?'地址不可用':status==='loaded'?'加载正常':status==='failed'?'加载失败':'正在检测…'}</span><p title={image.src}>{image.src.length>160?image.src.slice(0,160)+'…':image.src}</p>{inFolder&&<small className="article-image-where"><b>本机 images 文件夹</b> · {hosted?'传过图床（复制时直接用这个链接，不重复上传）':'还没传过图床，复制或导出图床版时再传'}</small>}{web&&onDownload&&<small className="article-image-where is-web"><b>图床链接</b> · <button type="button" className="article-image-inline" disabled={busy} onClick={onDownload}>下载到本机</button></small>}{local&&<small>本机或内嵌地址，跨平台使用前请上传到公网服务器。</small>}<div className="article-image-actions"><button onClick={onEdit}><Link size={13}/>更换链接</button>{web&&<button onClick={()=>setSaved(saveToGallery(image))} disabled={saved!==''}><Images size={13}/>{saved||'收藏到图库'}</button>}<button onClick={()=>{setStatus('loading');setRetry(x=>x+1);}} aria-label="重新检测图片"><RefreshCw size={13}/></button></div></div></article>;
}
export function ArticleImages({markdown,onReplace}:{markdown:string;onReplace:(expected:string,next:string)=>void}){
 const [open,setOpen]=useState(false),[selection,setSelection]=useState<{image:ArticleImage;source:string}|null>(null),[url,setUrl]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[uploading,setUploading]=useState<string|null>(null);
 const images=useMemo(()=>open?findArticleImages(markdown):[],[open,markdown]);
 const replace=(target:{image:ArticleImage;source:string},newUrl:string)=>{
  if(markdown!==target.source)throw Error('正文已变化，请重新选择这张图片');
  const next=replaceArticleImage(target.source,target.image,newUrl);onReplace(target.source,next);setSelection(null);setNotice('图片已替换，可在“AI 助手”撤销。');
 };
 const desktop=Boolean(getLocalImagesBridge());
 // 读得很快（一小段 localStorage），每次渲染重新读：下载、上传之后马上看得到
 const hostedNames=open?new Set(Object.keys(loadHostedLinks())):new Set<string>();
 const webUrls=[...new Set(images.map(image=>image.src).filter(src=>/^https?:\/\//i.test(src)))];
 const embeddedCount=images.filter(image=>isEmbeddedImage(image.src)).length;
 const folderCount=getLocalImagesBridge()?new Set(images.filter(image=>isLocalImage(image.src)).map(image=>image.src)).size:0;
 const uploadFolder=async()=>{
  const source=markdown;setError('');setNotice('');setUploading('准备上传…');
  try{
   const result=await uploadLocalImages(source,isLocalImage,async src=>{const blob=await readLocalImage(src);return blob.type==='image/gif'?blob:prepareImage(blob);},uploadImageBlob,(done,total)=>setUploading(`正在上传 ${done}/${total}…`));
   if(result.uploaded){onReplace(source,result.markdown);removePendingImages(images.map(image=>image.src).filter(src=>isLocalImage(src)&&!result.markdown.includes(src)));}
   setNotice(result.uploaded?`已把 ${result.uploaded} 张本机图片传到 PicGo 并换成链接，images 文件夹里的原图还在。可在“AI 助手”撤销。`:'');
   if(result.failed.length)setError(`${result.failed.length} 张上传失败：${result.failed.join('；')}`);
  }catch(e){setError(e instanceof Error?e.message:'上传失败');}
  finally{setUploading(null);}
 };
 /** 把图床图片下载到本机：存进 images/，正文换成本机路径；图床上的图不删，以后复制直接用原链接 */
 const download=async(urls:string[])=>{
  const source=markdown;setError('');setNotice('');setUploading('准备下载…');
  try{
   const bridge=getWechatBridge();
   const result=await downloadImagesToLocal(urls,{
    fetch:async url=>{
     if(bridge){const got=await bridge.fetchImage(url);if(!got.ok)throw new Error(got.error);return new Blob([got.data.bytes as BlobPart],{type:got.data.mime});}
     const response=await fetch(url);if(!response.ok)throw new Error(`下载失败（${response.status}）`);return response.blob();
    },
    prepare:blob=>prepareLocalOriginal(blob,loadLocalCompress()),
    save:(name,blob)=>saveLocalImage(name,blob),
   },(done,total)=>setUploading(`正在下载 ${done}/${total}…`));
   const count=Object.keys(result.replacements).length;
   if(count){onReplace(source,replaceUrlRefs(source,result.replacements));setNotice(`已下载 ${count} 张到本机\n· 正文里的链接换成了本机路径\n· 图床上的图没删，复制时直接用原链接\n· 想撤销：在「AI 助手」里撤销`);}
   if(result.failed.length)setError(`${result.failed.length} 张没下载下来\n${result.failed.slice(0,3).map(item=>`· ${item.url.slice(0,60)}：${item.reason}`).join('\n')}`);
  }catch(e){setError(e instanceof Error?e.message:'下载失败');}
  finally{setUploading(null);}
 };
 const uploadAll=async()=>{
  const source=markdown;setError('');setNotice('');setUploading('准备上传…');
  try{
   const result=await uploadEmbeddedImages(source,uploadImageBlob,(done,total)=>setUploading(`正在上传 ${done}/${total}…`));
   if(result.uploaded)onReplace(source,result.markdown);
   setNotice(result.uploaded?`已上传 ${result.uploaded} 张图片并替换为链接，可在“AI 助手”撤销。`:'');
   if(result.failed.length)setError(`${result.failed.length} 张上传失败：${result.failed.join('；')}`);
  }catch(e){setError(e instanceof Error?e.message:'上传失败');}
  finally{setUploading(null);}
 };
 return <>
  <button className="article-images-trigger" title="文章图片：检查正文里的图片、换链接、收藏到图库" onClick={()=>{setOpen(true);setError('');setNotice('');}}><Image size={15}/>文章图片</button>
  {open&&<Modal title="文章图片" onClose={()=>{setOpen(false);setSelection(null);}}><div className="article-images-panel">
   <p className="article-images-intro">共 {images.length} 处 Markdown 图片。失效链接需要原图或新的可访问地址。</p>
   {embeddedCount>0&&<div className="article-images-embedded"><span>{embeddedCount} 张图片嵌在正文里（Base64），公众号不一定能显示。打开 PicGo 后一键传到图床，换成链接。</span><button type="button" disabled={uploading!==null} onClick={()=>void uploadAll()}><CloudUpload size={14}/>{uploading??'全部上传到 PicGo 图床'}</button></div>}
   {desktop&&images.length>0&&<div className="article-images-summary">
    <div><span className="article-images-chip is-local">本机 {folderCount} 张</span><span className="article-images-chip is-web">图床 {webUrls.length} 张</span>{embeddedCount>0&&<span className="article-images-chip">内嵌 {embeddedCount} 张</span>}
     {webUrls.length>0&&<ul className="article-images-points"><li>图片存进 images/，正文里的链接换成本机路径</li><li>图床上的图不删；以后复制直接用原链接，不重复上传</li></ul>}
    </div>
    {webUrls.length>0&&<button type="button" disabled={uploading!==null} onClick={()=>void download(webUrls)}><Download size={14}/>{uploading??`把图床图片下载到本机（${webUrls.length} 张）`}</button>}
   </div>}
   {folderCount>0&&<div className="article-images-embedded"><span>需要正文里直接是图床链接时：<ul className="article-images-points"><li>把本机图片传到 PicGo，正文里换成图床链接</li><li>images 文件夹里的原图还在</li></ul></span><button type="button" disabled={uploading!==null} onClick={()=>void uploadFolder()}><CloudUpload size={14}/>{uploading??`换成图床链接（${folderCount} 张）`}</button></div>}
   {error&&<p className="article-images-error" role="alert">{error}</p>}{notice&&<p className="article-images-notice" role="status">{notice}</p>}
   {selection&&<form className="article-image-link-form" onSubmit={e=>{e.preventDefault();try{setError('');replace(selection,url);}catch(e){setError(e instanceof Error?e.message:'替换失败');}}}><label htmlFor="article-image-url">新的图片链接</label><input id="article-image-url" type="url" required value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://…"/><footer><button type="button" onClick={()=>setSelection(null)}>取消</button><button type="submit">应用链接</button></footer></form>}
   {!images.length?<div className="article-images-empty"><Image size={30}/><p>正文中还没有可管理的 Markdown 图片。</p><small>支持内联与引用式图片。HTML 图片或复杂跨行语法请在正文中修改。</small></div>:<div className="article-images-list">{images.map(image=><ImageItem key={image.start+':'+image.src} image={image} hosted={hostedNames.has(localImageName(image.src)??'')} busy={uploading!==null} onDownload={desktop&&/^https?:\/\//i.test(image.src)?()=>void download([image.src]):undefined} onEdit={()=>{setSelection({image,source:markdown});setUrl(image.src.startsWith('http')?image.src:'');setError('');setNotice('');}}/>)}</div>}
   <p className="article-images-footnote">检测仅表示当前浏览器能否加载。公众号图片转存仍需实际粘贴验收。</p>
  </div></Modal>}
 </>;
}
