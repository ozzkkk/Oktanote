/* Araç profil fotoğrafı: yalnızca kaydetme başarılıysa araca bağlanır. */
(function(){
  'use strict';
  var forms={new:{ref:null,staged:null,token:0,busy:false},edit:{ref:null,staged:null,token:0,busy:false}};
  function el(id){return document.getElementById(id);}
  function cleanup(id){if(!id)return;sessionAddedPhotoIds.delete(id);revokePhotoUrl(id);idbDeletePhotos([id]).catch(function(e){console.warn('Araç resmi temizlenemedi',e);});}
  function setBusy(kind,value){forms[kind].busy=value;var button=el(kind+'-vehicle-save');if(button)button.disabled=value;}
  async function preview(kind){var ref=forms[kind].ref,token=forms[kind].token,img=el(kind+'-vehicle-photo-preview');img.classList.add('hidden');img.removeAttribute('src');if(!ref)return;try{var url=await resolvePhotoUrl(ref);if(token===forms[kind].token && /^(blob:|data:image\/)/i.test(url)){img.src=url;img.classList.remove('hidden');}}catch(e){console.warn('Profil resmi okunamadı',e);}}
  function cancel(kind){var f=forms[kind];f.token++;cleanup(f.staged);f.staged=null;f.ref=null;setBusy(kind,false);var input=el(kind+'-vehicle-photo');if(input)input.value='';preview(kind);}
  function begin(kind,ref){cancel(kind);forms[kind].ref=ref||null;preview(kind);}
  function remove(kind){var f=forms[kind];f.token++;cleanup(f.staged);f.staged=null;f.ref=null;setBusy(kind,false);el(kind+'-vehicle-photo').value='';preview(kind);}
  async function validate(blob){if(typeof createImageBitmap==='function'){var image=await createImageBitmap(blob);try{if(!image.width||!image.height)throw new Error('Geçersiz resim');}finally{if(image.close)image.close();}return;}var url=URL.createObjectURL(blob);try{await new Promise(function(resolve,reject){var img=new Image(),timer=setTimeout(function(){reject(new Error('Resim doğrulanamadı'));},10000);img.onload=function(){clearTimeout(timer);img.naturalWidth&&img.naturalHeight?resolve():reject(new Error('Geçersiz resim'));};img.onerror=function(){clearTimeout(timer);reject(new Error('Geçersiz resim'));};img.src=url;});}finally{URL.revokeObjectURL(url);}}
  async function upload(kind,event){
    var f=forms[kind],file=event.target.files&&event.target.files[0];event.target.value='';if(!file||f.busy)return;
    if(!['image/jpeg','image/png','image/webp','image/avif'].includes(file.type)){showToast('Desteklenmeyen resim türü');return;}
    var token=++f.token;setBusy(kind,true);
    try{await YakitApp.waitForPhotoInit();var compressed=await compressImage(file),blob=compressed.blob;if(!blob||!blob.size||blob.size>15*1024*1024)throw new Error('Resim 15 MB sınırını aşıyor');await validate(blob);var id=window.crypto&&window.crypto.randomUUID?'p'+window.crypto.randomUUID():newPhotoId();await idbPutPhoto(id,blob,{width:compressed.width,height:compressed.height,originalName:file.name||''});if(token!==f.token){await idbDeletePhotos([id]);return;}cleanup(f.staged);f.staged=id;f.ref=IDB_PREFIX+id;sessionAddedPhotoIds.add(id);await preview(kind);
    }catch(e){console.warn('Araç resmi eklenemedi',e);if(token===f.token)showToast('Araç resmi eklenemedi');}finally{if(token===f.token)setBusy(kind,false);}
  }
  function reference(kind){return forms[kind].ref;}
  function busy(kind){return forms[kind].busy;}
  function saved(kind){var f=forms[kind];if(f.staged)sessionAddedPhotoIds.delete(f.staged);f.staged=null;f.ref=null;f.token++;setBusy(kind,false);}
  function removeUnreferenced(ref){if(!isIdbRef(ref))return;var id=refToId(ref),s=YakitApp.getState(),keep=new Set(collectIdbPhotoIds((s.vehicles||[]).concat(s.refuels||[],s.expenses||[])));if(!keep.has(id)){revokePhotoUrl(id);idbDeletePhotos([id]).catch(function(e){console.warn('Eski araç resmi silinemedi',e);});}}
  async function hydrate(root){var images=(root||document).querySelectorAll('[data-vehicle-profile]');images.forEach(async function(img){var id=img.dataset.vehicleProfile,v=YakitApp.getState().vehicles.find(function(x){return x.id===id;}),ref=v&&v.profilePhoto;if(!ref)return;try{var url=await resolvePhotoUrl(ref),current=YakitApp.getState().vehicles.find(function(x){return x.id===id;});if(img.isConnected&&current&&current.profilePhoto===ref&&/^(blob:|data:image\/)/i.test(url)){img.src=url;img.classList.remove('hidden');}}catch(e){console.warn('Araç resmi açılamadı',e);}});}
  document.addEventListener('DOMContentLoaded',function(){['new','edit'].forEach(function(kind){el(kind+'-vehicle-photo').addEventListener('change',function(e){upload(kind,e);});el(kind+'-vehicle-photo-remove').addEventListener('click',function(){remove(kind);});});});
  window.OktanoteVehiclePhotos={begin:begin,cancel:cancel,reference:reference,busy:busy,saved:saved,removeUnreferenced:removeUnreferenced,hydrate:hydrate};
})();
