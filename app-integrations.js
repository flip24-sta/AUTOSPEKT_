(() => {
  const cfg = window.AUTOSPEKT_CONFIG || {};
  const configured = Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase?.createClient);
  const app = document.querySelector('.app');
  const esc = (s='') => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const authToken = async () => (await client.auth.getSession()).data.session?.access_token || '';
  const api = async (path, options={}) => {
    const token = await authToken();
    const response = await fetch(`/api/${path}`, { ...options, headers:{'content-type':'application/json', ...(token?{authorization:`Bearer ${token}`}:{}) , ...(options.headers||{})} });
    const data = await response.json().catch(()=>null);
    if (!data) throw new Error('Táto služba zatiaľ nie je spustená.');
    if (!response.ok) throw new Error(data.error || 'Požiadavka zlyhala.');
    return data;
  };
  const style = document.createElement('style');
  style.textContent = `
    .as-status{display:flex;align-items:center;gap:7px;border:1px solid #ced0d1;border-radius:999px;padding:7px 10px;color:#3c464d;background:#f7f9fa;font-size:11px;font-weight:700;white-space:nowrap}.as-dot{width:7px;height:7px;background:#ff9c24;border-radius:99px}.as-status.live .as-dot{background:#12c55b;box-shadow:0 0 9px #12c55b88}
    .as-overlay{position:fixed;z-index:1000;inset:0;display:grid;place-items:center;background:#1b2226b3;padding:20px}.as-auth{width:min(440px,100%);border:1px solid #d2d3d4;border-radius:18px;background:#f7f8f9;padding:27px;box-shadow:0 25px 90px #0009}.as-auth h2{font:800 26px Manrope;margin:0 0 7px}.as-auth p{color:#59646c;line-height:1.55}.as-auth .field{margin:7px 0 12px}.as-auth-actions{display:flex;gap:9px;margin-top:10px}.as-auth-actions .btn{flex:1}.as-market-actions{display:flex;gap:7px;margin-top:10px}.as-market-actions .btn{font-size:11px;padding:8px}.as-photo-input{margin:8px 0 12px}.as-status-banner{margin:12px 32px 0;padding:10px 14px;border:1px solid #f2d4a6;border-radius:10px;background:#fbefe0;color:#7b520f;font-size:12px}
    .as-authbtn{border:0;border-radius:999px;padding:9px 15px;background:var(--orange,#ff7a1a);color:#111;font-weight:800;font-size:13px;white-space:nowrap;cursor:pointer}.as-authbtn.out{background:#f3f5f6;color:#1b2226;border:1px solid #ced0d1}.as-auth-close{margin-top:14px;background:none;border:0;color:#59646c;text-decoration:underline;cursor:pointer;width:100%}
    .as-market-actions{flex-wrap:wrap}.topbar .search{flex:0 1 535px;min-width:0}
    @media(max-width:800px){.topbar{gap:10px}.topbar .search{flex:1 1 0;width:auto}.topright{gap:10px;flex:none}#userNameTop,.userbtn>span:last-child{display:none}.pagehead{flex-wrap:wrap;gap:12px}}
    @media(max-width:480px){.as-long{display:none}.search input{padding:0 10px 0 40px}.usercircle{width:34px;height:34px}}
    @media(max-width:700px){.as-status{display:none}.as-authbtn{padding:8px 11px;font-size:12px}.as-status-banner{margin:10px 14px}}
  `;
  document.head.append(style);
  const status = document.createElement('div');
  status.className = `as-status ${configured?'':'demo'}`;
  status.innerHTML = `<i class="as-dot"></i><span>${configured?'Neprihlásený':'Demo · backend nepripojený'}</span>`;
  document.querySelector('.topright')?.prepend(status);
  const authBtn = document.createElement('button');
  authBtn.type = 'button';
  authBtn.className = 'as-authbtn';
  authBtn.innerHTML = 'Prihlásiť sa<span class="as-long"> / Registrácia</span>';
  document.querySelector('.topright')?.prepend(authBtn);
  const setUserLabel = (name) => {
    const top = document.querySelector('#userNameTop'); if (top) top.textContent = name || 'Hosť';
    const ini = document.querySelector('#userInitials');
    if (ini) ini.textContent = name ? name.split(/[\s@.]+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('') : '?';
  };
  setUserLabel('');
  const banner = document.createElement('div');
  banner.className = 'as-status-banner';
  banner.innerHTML = 'Demo režim: pred reálnym používaním nastav Supabase, Stripe, licencovaný register vozidiel a e-mailový účet. Zatiaľ sa nič neodosiela ani neschvaľuje ako overený údaj.';
  if(!configured)document.querySelector('.main')?.insertBefore(banner, document.querySelector('.main').children[1] || null);

  if (!configured) {
    authBtn.onclick = () => alert('Prihlásenie a registrácia zatiaľ nefungujú: stránka ešte nie je pripojená k databáze (Supabase). Po nastavení kľúčov v Netlify sa zapnú automaticky.');
    window.AUTOSPEKT_LIVE = false;
    return;
  }

  const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession:true, autoRefreshToken:true, detectSessionInUrl:true },
    realtime: { params:{ eventsPerSecond:5 } },
  });
  window.AUTOSPEKT_SUPABASE = client;
  window.AUTOSPEKT_LIVE = true;
  let currentUser = null, activeConversation = null, realtimeChannel = null;

  function showAuth(message='Prihlás sa alebo si vytvor účet.') {
    let overlay=document.querySelector('.as-overlay');
    if (!overlay) {
      overlay=document.createElement('div'); overlay.className='as-overlay';
      overlay.innerHTML=`<section class="as-auth"><div class="brand-word">AUTO<em style="color:var(--orange)">SPEKT</em></div><h2>Zabezpečený portál</h2><p data-auth-message></p><label class="label" for="asEmail">E-mail</label><input class="field" id="asEmail" type="email" autocomplete="email" required placeholder="meno@firma.sk"><label class="label" for="asPassword">Heslo</label><input class="field" id="asPassword" type="password" autocomplete="current-password" required minlength="8" placeholder="Aspoň 8 znakov"><div class="as-auth-actions"><button class="btn" id="asSignIn">Prihlásiť sa</button><button class="btn primary" id="asSignUp">Vytvoriť účet</button></div><button class="textlink" id="asForgot" style="margin-top:14px">Zabudnuté heslo</button></section>`;
      document.body.append(overlay);
      const close=document.createElement('button');close.type='button';close.className='as-auth-close';close.textContent='Zavrieť a len si prezerať';close.onclick=hideAuth;overlay.querySelector('.as-auth').append(close);
      const values=()=>({email:document.querySelector('#asEmail').value.trim(),password:document.querySelector('#asPassword').value});
      const msg=overlay.querySelector('[data-auth-message]');
      overlay.querySelector('#asSignIn').onclick=async()=>{const v=values();try{const {error}=await client.auth.signInWithPassword(v);if(error)throw error;overlay.remove()}catch(e){msg.textContent=e.message}};
      overlay.querySelector('#asSignUp').onclick=async()=>{const v=values();try{const {data,error}=await client.auth.signUp({...v,options:{emailRedirectTo:`${location.origin}/`,data:{display_name:v.email.split('@')[0]}}});if(error)throw error;msg.textContent=data.session?'Účet je pripravený.':'Skontroluj e-mail a potvrď registráciu.'}catch(e){msg.textContent=e.message}};
      overlay.querySelector('#asForgot').onclick=async()=>{const {email}=values();if(!email){msg.textContent='Najprv zadaj e-mail.';return}const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:`${location.origin}/`});msg.textContent=error?.message||'Odkaz na obnovu hesla sme poslali e-mailom.'};
    }
    overlay.querySelector('[data-auth-message]').textContent=message;
    if(app)app.inert=true;
  }
  function hideAuth(){document.querySelector('.as-overlay')?.remove();if(app)app.inert=false}

  async function loadProfile(user) {
    const {data,error}=await client.from('profiles').select('*').eq('id',user.id).maybeSingle();
    if(error)throw error;
    if(!data){const {error:upsertError}=await client.from('profiles').upsert({id:user.id,email:user.email||'',display_name:user.user_metadata?.display_name||'',city:'Slovensko'});if(upsertError)throw upsertError;setUserLabel(user.user_metadata?.display_name||user.email?.split('@')[0]||'');return}
    const name=data.display_name||user.email?.split('@')[0]||'Používateľ';setUserLabel(name);
    if(typeof state !== 'undefined'){state.profile.name=name;state.profile.email=data.email||user.email||'';state.profile.location=data.city||'Slovensko';}
    document.querySelector('#userNameTop').textContent=name;
    document.querySelector('#profileName').value=name;
    document.querySelector('#profileEmail').value=data.email||user.email||'';
    document.querySelector('#profileLocation').value=data.city||'Slovensko';
  }
  async function loadEntitlements(){
    const {data,error}=await client.from('purchases').select('product,status,purchased_at').eq('status','active').order('purchased_at',{ascending:false});
    if(error)throw error;
    const products=new Set((data||[]).map(x=>x.product));
    const plan=products.has('complete')?'full':products.has('sell')?'sell':products.has('buy')?'buy':'free';
    if(typeof state !== 'undefined'){state.plan=plan;window.persist?.();window.renderPlans?.();window.renderCourses?.();window.renderVehicles?.();}
    return products;
  }
  async function loadRemoteChecklists(){
    const {data,error}=await client.from('checklists').select('id,title,vin,plate,payload,updated_at').order('updated_at',{ascending:false});
    if(error)throw error;
    const local=JSON.parse(localStorage.getItem('autospekt_check_records_v1')||'[]');
    const byLocalId=new Map(local.map(record=>[String(record.id),record]));
    const remote=[];
    for(const row of data||[]){
      const p=row.payload||{}, id=String(p.local_id||row.id), old=byLocalId.get(id), photos={...(old?.photos||{})};
      if(!old&&p.photo_paths){
        for(const [group,paths] of Object.entries(p.photo_paths)){
          const urls=[];
          for(const path of paths||[]){const {data:signed,error:signedError}=await client.storage.from('checklist-photos').createSignedUrl(path,3600);if(!signedError&&signed?.signedUrl)urls.push(signed.signedUrl)}
          photos[group]=urls;
        }
      }
      remote.push({id,title:row.title,date:p.date,vin:row.vin,plate:row.plate,mileage:p.fields?.mileage||'',fields:p.fields||{},photos,updatedAt:row.updated_at});
    }
    const remoteIds=new Set(remote.map(x=>String(x.id)));
    const combined=[...remote,...local.filter(x=>!remoteIds.has(String(x.id)))];
    localStorage.setItem('autospekt_check_records_v1',JSON.stringify(combined));
    window.renderSavedChecks?.();window.renderVehicles?.();
  }
  // ---------- Marketplace: listings, favourites and messages go straight to Supabase (RLS + database functions) ----------
  const BUCKET='vehicle-listings', FALLBACK_IMG='data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22900%22%20height%3D%22600%22%3E%3Crect%20width%3D%22900%22%20height%3D%22600%22%20fill%3D%22%23eef1f2%22%2F%3E%3Ctext%20x%3D%22450%22%20y%3D%22310%22%20fill%3D%22%2359646c%22%20font-family%3D%22sans-serif%22%20font-size%3D%2238%22%20text-anchor%3D%22middle%22%3EBez%20fotografie%3C%2Ftext%3E%3C%2Fsvg%3E';
  const FIELDS='id,seller_id,title,description,make,model,year,mileage_km,fuel,price_eur,city,image_urls,status,academy_priority,boost_until,expires_at,created_at,power_kw,engine_ccm,transmission,body_type,drive,color,doors,seats,stk_until,ek_until,features,phone';
  const MAX_PHOTOS=20, STATUS={active:'Aktívny',sold:'Predané',expired:'Vypršaný',draft:'Koncept'};
  const say=m=>toast(esc(m));
  const isMine=x=>Boolean(currentUser&&x.seller_id===currentUser.id);
  const isLive=x=>x.status==='active'&&(!x.expires_at||new Date(x.expires_at)>new Date());
  const statusOf=x=>x.status==='active'&&!isLive(x)?'expired':x.status;
  let market=[], mine=[], favRows=[], favIds=new Set(), searchText='';
  const must=({data,error})=>{if(error)throw error;return data};
  const findListing=id=>[...mine,...market,...favRows].find(x=>x.id===id);

  // Extra page with everybody's listings; "Moje inzeráty" shows only the signed-in seller's own
  PAGES.market='Marketplace';
  const adsPage=document.querySelector('#ads');
  adsPage.insertAdjacentHTML('beforebegin','<div class="page" id="market"><div class="pagehead"><div><div class="eyebrow">Marketplace AUTOSPEKT</div><h1>Všetky inzeráty</h1><p id="marketInfo">Aktuálna ponuka vozidiel.</p></div><button class="btn primary" data-action="newAd">＋ Pridať inzerát</button></div><div class="ad-list" id="marketAds"></div></div>');
  const marketNav=document.createElement('button');
  marketNav.dataset.page='market';marketNav.innerHTML='<span class="navico">▦</span><span class="navtext">Marketplace</span>';
  marketNav.onclick=()=>go('market');
  document.querySelector('.nav [data-page="ads"]').before(marketNav);
  document.querySelectorAll('.nav button').forEach(b=>{const t=b.querySelector('.navtext')?.textContent;if(t){b.title=t;b.setAttribute('aria-label',t)}});
  const homeLink=document.querySelector('.ad-section .textlink');
  if(homeLink){homeLink.textContent='Všetky inzeráty ›';homeLink.onclick=()=>go('market')}

  function card(x,own=false){
    const st=statusOf(x), fav=favIds.has(x.id);
    return `<article class="ad" data-open="${esc(x.id)}"><div class="ad-photo" style="background-image:url('${esc(x.image_urls?.[0]||FALLBACK_IMG)}')"></div>${own?`<span class="adtag" style="background:${st==='active'?'#0f9d49':'#59636b'}">${esc(STATUS[st]||st)}</span>`:x.academy_priority?'<span class="adtag">♛ TOP · AKADÉMIA</span>':''}${own?'':`<button class="favbtn ${fav?'on':''}" data-live-fav="${esc(x.id)}" aria-label="${fav?'Odobrať z obľúbených':'Pridať do obľúbených'}">${fav?'♥':'♡'}</button>`}<div class="ad-body"><h3><a href="?inzerat=${esc(x.id)}">${esc(x.title)}</a></h3><div class="hint">${esc(x.year||'—')} · ${x.mileage_km==null?'—':Number(x.mileage_km).toLocaleString('sk-SK')} km · ${esc(x.city||'Slovensko')}</div><div class="ad-bottom"><span class="price">${Number(x.price_eur).toLocaleString('sk-SK')} €</span><span class="views">${esc(x.fuel||'')}</span></div>${own?`<div class="as-market-actions"><button class="btn small" data-edit="${esc(x.id)}">Upraviť</button>${st==='active'?`<button class="btn small" data-status="sold" data-id="${esc(x.id)}">Predané</button>`:`<button class="btn primary small" data-status="active" data-id="${esc(x.id)}">Znova zverejniť</button>`}<button class="btn small" data-status="removed" data-id="${esc(x.id)}">Odobrať</button></div>`:''}</div></article>`;
  }
  const fill=(id,html)=>{const el=document.querySelector('#'+id);if(el)el.innerHTML=html};
  const empty=t=>`<div class="empty">${t}</div>`;
  function renderMarket(){
    fill('homeAds',market.slice(0,4).map(x=>card(x)).join('')||empty('Zatiaľ tu nie sú žiadne inzeráty. Pridaj prvý.'));
    fill('marketAds',market.map(x=>card(x)).join('')||empty(searchText?'Hľadaniu nezodpovedá žiadny inzerát.':'Zatiaľ tu nie sú žiadne inzeráty. Pridaj prvý.'));
    document.querySelector('#marketInfo').textContent=searchText?`Výsledky hľadania: ${searchText}`:'Aktuálna ponuka vozidiel.';
    fill('allAds',mine.map(x=>card(x,true)).join('')||empty(currentUser?'Zatiaľ nemáš vlastný inzerát.':'Po prihlásení tu uvidíš svoje inzeráty.'));
    fill('favoriteAds',favRows.map(x=>card(x)).join('')||empty(currentUser?'Zatiaľ nemáš obľúbené vozidlá.':'Po prihlásení si môžeš ukladať obľúbené vozidlá.'));
  }
  // The prototype's garage and boost pages read state.ads, so give them real own listings instead of sample cars
  window.renderAds=()=>{renderMarket();window.renderBoost()};
  window.renderBoost=()=>{
    const live=mine.filter(isLive), boosted=live.filter(x=>x.boost_until&&new Date(x.boost_until)>new Date());
    const member=document.querySelector('#boost .kpi b');if(member)member.textContent=state.plan==='free'?'NEAKTÍVNE':'AKTÍVNE';
    document.querySelector('#academyAdCount').textContent=live.filter(x=>x.academy_priority).length;
    document.querySelector('#boostCount').textContent=boosted.length;
    fill('boostList',live.map(x=>`<div class="listrow"><div class="listicon">🚘</div><div class="listmain"><b>${esc(x.title)}</b><small>${boosted.includes(x)?'Topované':x.academy_priority?'Zvýhodnené členstvom Academy':'Bežný inzerát'}</small></div></div>`).join('')||empty('Zatiaľ nemáš aktívny inzerát.'));
  };
  function syncGarage(){
    state.ads=mine.map(x=>({id:x.id,title:esc(x.title),price:x.price_eur,year:x.year,km:x.mileage_km,academy:x.academy_priority,boost:false,owner:'user',img:x.image_urls?.[0]||FALLBACK_IMG}));
    window.persist();window.renderVehicles();
  }

  async function loadMarket(){
    let q=client.from('listings').select(FIELDS).eq('status','active').gt('expires_at',new Date().toISOString());
    const s=searchText.replace(/[^\p{L}\p{N}\s-]/gu,' ').trim();
    for(const word of s.split(/\s+/).filter(Boolean).slice(0,6))q=q.or(['title','city','fuel','description'].map(f=>`${f}.ilike.*${word}*`).join(','));
    market=must(await q.order('academy_priority',{ascending:false}).order('created_at',{ascending:false}).limit(100))||[];
  }
  async function loadOwn(){
    if(!currentUser){mine=[];favRows=[];favIds=new Set();return}
    const [own,favs]=await Promise.all([
      client.from('listings').select(FIELDS).eq('seller_id',currentUser.id).neq('status','removed').order('created_at',{ascending:false}).limit(200),
      client.from('favorites').select(`listing_id,listings(${FIELDS})`).order('created_at',{ascending:false}).limit(200),
    ]);
    mine=must(own)||[];
    favRows=(must(favs)||[]).map(f=>f.listings).filter(x=>x&&isLive(x));
    favIds=new Set((favs.data||[]).map(f=>f.listing_id));
  }
  async function refreshMarket(){
    try{await Promise.all([loadMarket(),loadOwn()])}
    catch(e){console.error('AUTOSPEKT inzeráty:',e);say('Inzeráty sa nepodarilo načítať: '+e.message)}
    syncGarage();window.renderAds();if(detailId&&detailRow)renderDetail();
  }

  const pathOf=url=>decodeURIComponent(String(url).split(`/public/${BUCKET}/`)[1]||'');
  async function dropPhotos(urls){const paths=urls.map(pathOf).filter(p=>currentUser&&p.startsWith(currentUser.id+'/'));if(paths.length){const {error}=await client.storage.from(BUCKET).remove(paths);if(error)console.warn('Fotky sa nezmazali:',error.message)}}
  // Shrink to max 1600 px JPEG before upload: faster, saves storage and drops GPS data from phone photos
  async function shrinkPhoto(file){
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      const k=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight)), c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));
      const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
      const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.82));
      if(!blob)throw new Error('empty');
      return blob;
    }catch{throw new Error(`Fotku „${file.name}“ sa nepodarilo spracovať.`)}
    finally{URL.revokeObjectURL(url)}
  }
  async function uploadPhotos(files,done,progress){
    if(files.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)))throw new Error('Fotky musia byť JPG, PNG alebo WebP.');
    for(let i=0;i<files.length;i+=4){
      progress(i,files.length);
      const results=await Promise.allSettled(files.slice(i,i+4).map(async f=>{
        const blob=await shrinkPhoto(f), path=`${currentUser.id}/${crypto.randomUUID()}.jpg`;
        must(await client.storage.from(BUCKET).upload(path,blob,{upsert:false,contentType:'image/jpeg'}));
        return client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      }));
      done.push(...results.filter(r=>r.status==='fulfilled').map(r=>r.value));
      const bad=results.find(r=>r.status==='rejected');if(bad)throw bad.reason;
    }
  }
  function showFormError(msg){let box=document.querySelector('#asFormError');if(!box){box=document.createElement('div');box.id='asFormError';box.setAttribute('role','alert');box.style.cssText='margin-top:12px;padding:11px 13px;border-radius:10px;background:#fdecec;border:1px solid #d66;color:#8f1d1d;font-weight:700';document.querySelector('#modalBody')?.append(box)}box.textContent='Inzerát sa neuložil: '+msg;box.scrollIntoView({block:'nearest'})}

  const CHOICES={
    transmission:['Manuálna','Automatická','Poloautomatická'],
    body_type:['Hatchback','Sedan','Liftback','Kombi','SUV','MPV','Kupé','Kabriolet','Pick-up','Dodávka','Iná'],
    drive:['Predný','Zadný','4×4'],
    color:['Biela','Čierna','Sivá','Strieborná','Modrá','Červená','Zelená','Hnedá','Béžová','Žltá','Oranžová','Iná'],
  };
  const EQUIPMENT={
    'Bezpečnosť':['ABS','ESP','Airbagy','ISOFIX','Asistent mŕtveho uhla','Asistent jazdy v pruhu','Núdzové brzdenie','Alarm'],
    'Komfort':['Manuálna klimatizácia','Automatická klimatizácia','Vyhrievané sedadlá','Vyhrievaný volant','Kožené sedadlá','Elektrické okná','Elektrické sedadlá','Tempomat','Adaptívny tempomat','Bezkľúčové ovládanie','Nezávislé kúrenie','Panoramatická strecha'],
    'Multimédiá':['Navigácia','Bluetooth','Apple CarPlay / Android Auto','USB','Head-up displej','Digitálny prístrojový panel'],
    'Parkovanie a svetlá':['Parkovacie senzory','Parkovacia kamera','Parkovací asistent','LED svetlomety','Xenónové svetlomety','Hmlové svetlá'],
    'Ostatné':['Ťažné zariadenie','Hliníkové disky','Strešné nosiče','Druhá sada kolies','Servisná knižka','Prvý majiteľ','Nehavarované','Kúpené na Slovensku','Možný odpočet DPH'],
  };
  function openListingForm(x=null){
    if(!currentUser){showAuth('Na pridanie inzerátu sa prihlás alebo si vytvor účet.');return}
    const v=k=>esc(x?.[k]??''), fuels=['Diesel','Benzín','Hybrid','Elektro','LPG'];
    const num=(id,key,label,ph)=>`<div><label class="label" for="${id}">${label}</label><input class="field" id="${id}" type="number" min="1" step="1" value="${v(key)}" placeholder="${ph}"></div>`;
    const pick=(id,key,label)=>{const list=CHOICES[key], cur=x?.[key]||'';return `<div><label class="label" for="${id}">${label}</label><select class="field" id="${id}"><option value="">Neuvedené</option>${[...list,...(cur&&!list.includes(cur)?[cur]:[])].map(o=>`<option ${o===cur?'selected':''}>${esc(o)}</option>`).join('')}</select></div>`};
    const date=(id,key,label)=>`<div><label class="label" for="${id}">${label}</label><input class="field" id="${id}" type="date" min="2000-01-01" max="2100-01-01" value="${v(key)}"></div>`;
    const have=x?.features||[], known=Object.values(EQUIPMENT).flat(), groups={...EQUIPMENT}, extra=have.filter(f=>!known.includes(f));
    if(extra.length)groups['Ďalšie']=extra;
    const details=`<h3 class="ad-sub">Technické údaje <small>nepovinné</small></h3><div class="row3">${num('adKw','power_kw','Výkon (kW)','110')}${num('adCcm','engine_ccm','Objem motora (cm³)','1968')}${pick('adTransmission','transmission','Prevodovka')}</div><div class="row3">${pick('adBody','body_type','Karoséria')}${pick('adDrive','drive','Pohon')}${pick('adColor','color','Farba')}</div><div class="row3">${num('adDoors','doors','Počet dverí','5')}${num('adSeats','seats','Počet miest','5')}<div></div></div><div class="row">${date('adStk','stk_until','STK platí do')}${date('adEk','ek_until','EK platí do')}</div><details class="ad-equip" ${have.length?'open':''}><summary>Výbava <small>nepovinné</small></summary><div id="adFeatures">${Object.entries(groups).map(([name,items])=>`<fieldset><legend>${name}</legend>${items.map(f=>`<label><input type="checkbox" value="${esc(f)}" ${have.includes(f)?'checked':''}> ${esc(f)}</label>`).join('')}</fieldset>`).join('')}</div></details><label class="label" for="adPhone">Telefón (nepovinný, v inzeráte ho uvidí každý)</label><input class="field" id="adPhone" type="tel" autocomplete="tel" maxlength="24" value="${v('phone')}" placeholder="+421 900 000 000">`;
    let photos=[...(x?.image_urls||[])], busy=false;
    const save=async()=>{
      if(busy)return;busy=true;
      const btn=document.querySelector('#modalFoot .primary'), label=btn.textContent, added=[];
      btn.disabled=true;btn.textContent='Ukladám…';
      try{
        const g=id=>document.querySelector('#'+id).value.trim(), files=[...document.querySelector('#adPhotos').files];
        if(g('adName').length<4||!(Number(g('adPrice'))>0))throw new Error('Doplň názov (aspoň 4 znaky) a platnú cenu.');
        if(photos.length+files.length>MAX_PHOTOS)throw new Error(`Inzerát môže mať najviac ${MAX_PHOTOS} fotografií, teraz ich je ${photos.length+files.length}.`);
        await uploadPhotos(files,added,(i,n)=>{btn.textContent=`Nahrávam fotky ${i+1}–${Math.min(i+4,n)} z ${n}…`});btn.textContent='Ukladám…';
        must(await client.rpc('save_listing',{p_id:x?.id||null,p:{title:g('adName'),price_eur:g('adPrice'),year:g('adYear'),mileage_km:g('adKm'),fuel:g('adFuel'),city:g('adCity'),description:g('adDesc'),image_urls:[...photos,...added],power_kw:g('adKw'),engine_ccm:g('adCcm'),transmission:g('adTransmission'),body_type:g('adBody'),drive:g('adDrive'),color:g('adColor'),doors:g('adDoors'),seats:g('adSeats'),stk_until:g('adStk'),ek_until:g('adEk'),phone:g('adPhone'),features:[...document.querySelectorAll('#adFeatures input:checked')].map(i=>i.value)}}));
        await dropPhotos((x?.image_urls||[]).filter(u=>!photos.includes(u)));
        closeModal();await refreshMarket();if(x&&detailId)await loadDetail();else go('ads');toast(x?'Zmeny sú uložené.':'Inzerát je zverejnený.');
      }catch(e){await dropPhotos(added);showFormError(e.message)}
      finally{busy=false;btn.disabled=false;btn.textContent=label}
    };
    openModal(x?'Upraviť inzerát':'Pridať inzerát',`<div class="row"><div><label class="label" for="adName">Názov inzerátu</label><input class="field" id="adName" maxlength="120" value="${v('title')}" placeholder="Škoda Octavia 2.0 TDI DSG"></div><div><label class="label" for="adPrice">Cena (€)</label><input class="field" id="adPrice" type="number" min="1" step="any" value="${v('price_eur')}" placeholder="18490"></div></div><div class="row3"><div><label class="label" for="adYear">Rok</label><input class="field" id="adYear" type="number" value="${v('year')}" placeholder="2018"></div><div><label class="label" for="adKm">Kilometre</label><input class="field" id="adKm" type="number" min="0" value="${v('mileage_km')}" placeholder="147000"></div><div><label class="label" for="adFuel">Palivo</label><select class="field" id="adFuel">${fuels.map(f=>`<option ${x?.fuel===f?'selected':''}>${f}</option>`).join('')}</select></div></div><label class="label" for="adCity">Mesto</label><input class="field" id="adCity" maxlength="100" value="${v('city')}" placeholder="Nitra"><label class="label" for="adDesc">Opis</label><textarea class="field" id="adDesc" rows="4" maxlength="5000" placeholder="Servisná história, výbava, stav, známe nedostatky…">${v('description')}</textarea>${details}<div class="photos" id="adCurrentPhotos"></div><label class="label" for="adPhotos">${x?'Pridať fotografie':'Fotografie'} (spolu max. ${MAX_PHOTOS}, JPG/PNG/WebP)</label><input class="field as-photo-input" id="adPhotos" type="file" accept="image/jpeg,image/png,image/webp" multiple>`,[['Zrušiť',closeModal,'btn'],[x?'Uložiť zmeny':'Zverejniť inzerát',save,'btn primary']]);
    const thumbs=()=>{const el=document.querySelector('#adCurrentPhotos');el.innerHTML=photos.map((u,i)=>`<div class="photo"><img src="${esc(u)}" alt="Fotografia ${i+1}"><button type="button" data-i="${i}" aria-label="Odstrániť fotografiu">×</button></div>`).join('');el.querySelectorAll('button').forEach(b=>b.onclick=()=>{photos.splice(Number(b.dataset.i),1);thumbs()})};
    thumbs();
  }
  // ---------- Listing page: own URL (?inzerat=<id>), gallery, all details, contact form ----------
  PAGES.detail='Inzerát';
  adsPage.insertAdjacentHTML('beforebegin','<div class="page" id="detail"></div>');
  const detailCss=document.createElement('style');
  detailCss.textContent=`
    .ad-sub{font:700 16px Manrope;margin:22px 0 0;padding-top:18px;border-top:1px solid #dcdedf}.ad-sub small,.ad-equip summary small{color:var(--muted);font-weight:400;font-size:12px}.ad-equip{margin:16px 0 4px;border:1px solid #dcdedf;border-radius:11px;padding:12px 14px}.ad-equip summary{cursor:pointer;font-weight:700}.ad-equip fieldset{border:0;padding:0;margin:14px 0 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:4px 12px}.ad-equip legend{color:var(--orange2);font-size:12px;font-weight:700;margin-bottom:6px}.ad-equip label{display:flex;gap:8px;align-items:center;font-size:14px;padding:5px 0;cursor:pointer}.ad-equip input{accent-color:var(--orange);width:17px;height:17px;flex:none}
    .ld-equip{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:9px 16px}.ld-equip li::before{content:'✓';color:var(--green);font-weight:800;margin-right:8px}
    .ld-top{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px}.ld-top>div{display:flex;gap:8px;flex-wrap:wrap}
    .ld-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:18px;align-items:start}.ld-col{display:grid;gap:16px;min-width:0}
    .ld-main{position:relative;background:#fbfdfe;border:1px solid #dee0e1;border-radius:15px;overflow:hidden}.ld-main>img{display:block;width:100%;height:min(62vh,600px);object-fit:contain;cursor:zoom-in}
    .ld-nav{position:absolute;top:50%;transform:translateY(-50%);width:46px;height:46px;border-radius:50%;border:1px solid #ffffff3d;background:#0b0f13c9;color:#fff;font-size:26px;line-height:1}.ld-prev{left:12px}.ld-next{right:12px}
    .ld-count{color:#fff;position:absolute;right:12px;bottom:12px;background:#0b0f13d9;border-radius:99px;padding:5px 12px;font-size:12px;font-weight:700}
    .ld-thumbs{display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px;margin-top:10px}.ld-thumbs button{padding:0;border:2px solid transparent;border-radius:10px;overflow:hidden;background:#f7f8f9;aspect-ratio:4/3}.ld-thumbs button.on{border-color:var(--orange)}.ld-thumbs img{width:100%;height:100%;object-fit:cover;display:block}
    .ld-box{background:linear-gradient(145deg,#f6f7f8,#f7f9fa);border:1px solid #dfe0e1;border-radius:15px;padding:20px}.ld-box h1{font:800 27px/1.25 Manrope;margin:8px 0 6px;overflow-wrap:anywhere}.ld-box h2{font:700 18px Manrope;margin:0 0 14px}.ld-price{color:var(--orange2);font:800 31px Manrope;margin:12px 0}
    .ld-facts{display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:10px;margin:0}.ld-facts div{background:#f8fafb;border:1px solid #e2e3e4;border-radius:11px;padding:12px 14px}.ld-facts dt{color:var(--muted);font-size:12px}.ld-facts dd{margin:4px 0 0;font-weight:700;font-size:15px;overflow-wrap:anywhere}
    .ld-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;font-size:15px;margin:0}.ld-side{position:sticky;top:90px}.ld-box .btn.wide{width:100%;margin-top:9px;padding:13px}
    .ld-full{position:fixed;inset:0;z-index:1100;background:#000000f2;display:grid;place-items:center}.ld-full>img{max-width:100vw;max-height:100vh;object-fit:contain}.ld-close{position:absolute;right:16px;top:16px;width:46px;height:46px;border-radius:50%;border:1px solid #ffffff3d;background:#0b0f13c9;color:#fff;font-size:24px}
    .ad h3 a{color:inherit;text-decoration:none}.ad h3 a:hover{text-decoration:underline}
    @media(max-width:1150px){.ld-grid{grid-template-columns:minmax(0,1fr)}.ld-col{display:contents}.ld-col>*{order:2;min-width:0}.ld-col>:first-child{order:0}.ld-side{position:static;order:1;min-width:0}.ld-thumbs{display:flex;overflow-x:auto;padding-bottom:6px}.ld-thumbs button{flex:0 0 92px}}
    @media(max-width:800px){.ld-main>img{height:auto;max-height:60vh;aspect-ratio:4/3}.ld-box{padding:15px}.ld-box h1{font-size:22px}.ld-price{font-size:26px}.ld-facts{grid-template-columns:1fr 1fr}}`;
  document.head.append(detailCss);
  const UUID=/^[0-9a-f-]{36}$/i, detailEl=document.querySelector('#detail');
  const urlListing=()=>{const id=new URLSearchParams(location.search).get('inzerat');return UUID.test(id||'')?id:null};
  let detailId=null, detailRow=null, shot=0, fromApp=false;
  const goPage=window.go;
  const highlight=()=>document.querySelector('.nav [data-page="market"]')?.classList.add('active');
  window.go=id=>{ // leaving the listing page also clears its address
    if(id!=='detail'&&detailId){detailId=null;detailRow=null;closeFull();if(urlListing())history.pushState({page:id},'',location.pathname)}
    goPage(id);
  };
  async function openListing(id,push=true){
    if(push){history.replaceState({...history.state,page:document.querySelector('.page.active')?.id,y:scrollY},'');history.pushState({page:'detail'},'',`?inzerat=${encodeURIComponent(id)}`);fromApp=true}
    detailId=id;shot=0;detailRow=findListing(id)||null;
    goPage('detail');highlight();renderDetail(!detailRow);
    await loadDetail();
  }
  async function loadDetail(){
    const id=detailId;if(!id)return;
    const {data,error}=await client.from('listings').select(FIELDS).eq('id',id).maybeSingle();
    if(id!==detailId)return;
    if(error){if(!detailRow)detailEl.innerHTML=empty('Inzerát sa nepodarilo načítať: '+esc(error.message));return}
    detailRow=data;renderDetail();
  }
  const photosOf=x=>x.image_urls?.length?x.image_urls:[FALLBACK_IMG];
  function showShot(i){
    const imgs=photosOf(detailRow);shot=(i+imgs.length)%imgs.length;
    document.querySelectorAll('.ld-main>img,.ld-full>img').forEach(el=>{el.src=imgs[shot];el.alt=`${detailRow.title}, fotografia ${shot+1}`});
    document.querySelectorAll('.ld-count').forEach(el=>el.textContent=`${shot+1} / ${imgs.length}`);
    detailEl.querySelectorAll('[data-shot]').forEach((b,n)=>{b.classList.toggle('on',n===shot);const strip=b.parentElement;if(n===shot&&strip.scrollWidth>strip.clientWidth)strip.scrollLeft=b.offsetLeft-strip.offsetLeft-strip.clientWidth/2+b.clientWidth/2});
  }
  function closeFull(){document.querySelector('.ld-full')?.remove()}
  const arrows=n=>n>1?'<button class="ld-nav ld-prev" data-step="-1" aria-label="Predchádzajúca fotografia">‹</button><button class="ld-nav ld-next" data-step="1" aria-label="Ďalšia fotografia">›</button><span class="ld-count"></span>':'';
  function openFull(){
    if(!detailRow.image_urls?.length)return;
    const el=document.createElement('div');el.className='ld-full';el.setAttribute('role','dialog');el.setAttribute('aria-label','Fotografie');
    el.innerHTML=`<img>${arrows(photosOf(detailRow).length)}<button class="ld-close" aria-label="Zavrieť">×</button>`;
    el.onclick=e=>{const s=e.target.closest('[data-step]');if(s)showShot(shot+Number(s.dataset.step));else if(e.target.tagName!=='IMG')closeFull()};
    document.body.append(el);showShot(shot);el.querySelector('.ld-close').focus();
  }
  function renderDetail(loading=false){
    const x=detailRow, back='<button class="btn" data-ld="back">‹ Späť</button>';
    if(!x){detailEl.innerHTML=`<div class="ld-top">${back}</div>${empty(loading?'Načítavam inzerát…':'Tento inzerát už nie je v ponuke.')}`;if(!loading)document.title='Inzerát — AUTOSPEKT';return}
    const typed=document.querySelector('#ldMessage')?.value||'', imgs=photosOf(x), own=isMine(x), st=statusOf(x), fav=favIds.has(x.id), day=d=>d?new Date(d).toLocaleDateString('sk-SK'):'';
    const facts=[['Značka',x.make],['Model',x.model],['Rok výroby',x.year],['Najazdené',x.mileage_km==null?'':Number(x.mileage_km).toLocaleString('sk-SK')+' km'],['Palivo',x.fuel],['Výkon',x.power_kw?`${x.power_kw} kW (${Math.round(x.power_kw*1.35962)} k)`:''],['Objem motora',x.engine_ccm?x.engine_ccm.toLocaleString('sk-SK')+' cm³':''],['Prevodovka',x.transmission],['Karoséria',x.body_type],['Pohon',x.drive],['Farba',x.color],['Počet dverí',x.doors],['Počet miest',x.seats],['STK platí do',day(x.stk_until)],['EK platí do',day(x.ek_until)],['Lokalita',x.city],['Pridané',day(x.created_at)],['Platí do',day(x.expires_at)]].filter(f=>f[1]);
    document.title=`${x.title} — AUTOSPEKT`;
    detailEl.innerHTML=`<div class="ld-top">${back}<div>${own?'':`<button class="btn" data-live-fav="${esc(x.id)}">${fav?'♥ V obľúbených':'♡ Uložiť'}</button>`}<button class="btn" data-ld="share">Kopírovať odkaz</button></div></div>
      <div class="ld-grid"><div class="ld-col"><section aria-label="Fotografie"><div class="ld-main"><img data-ld="full">${arrows(imgs.length)}</div>${imgs.length>1?`<div class="ld-thumbs">${imgs.map((u,i)=>`<button data-shot="${i}" aria-label="Fotografia ${i+1}"><img src="${esc(u)}" alt="" loading="lazy"></button>`).join('')}</div>`:''}</section>
      <section class="ld-box"><h2>Údaje o vozidle</h2><dl class="ld-facts">${facts.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>
      ${x.features?.length?`<section class="ld-box"><h2>Výbava</h2><ul class="ld-equip">${x.features.map(f=>`<li>${esc(f)}</li>`).join('')}</ul></section>`:''}
      <section class="ld-box"><h2>Opis</h2><p class="ld-text">${esc(x.description||'Predajca nepridal opis.')}</p></section></div>
      <aside class="ld-side"><div class="ld-box">${st!=='active'?`<span class="pill">${esc(STATUS[st]||st)}</span>`:x.academy_priority?'<span class="pill">♛ TOP · AKADÉMIA</span>':''}<h1>${esc(x.title)}</h1><div class="hint">${[x.year,x.mileage_km==null?'':Number(x.mileage_km).toLocaleString('sk-SK')+' km',x.fuel,x.city].filter(Boolean).map(esc).join(' · ')}</div><div class="ld-price">${Number(x.price_eur).toLocaleString('sk-SK')} €</div>
      ${x.phone?`<a class="btn wide" style="display:block;text-align:center;text-decoration:none;margin-bottom:9px" href="tel:${esc(x.phone.replace(/[^+0-9]/g,''))}">☎ ${esc(x.phone)}</a>`:''}${own?`<button class="btn primary wide" data-edit="${esc(x.id)}">Upraviť inzerát</button>${st==='active'?`<button class="btn wide" data-status="sold" data-id="${esc(x.id)}">Označiť ako predané</button>`:`<button class="btn wide" data-status="active" data-id="${esc(x.id)}">Znova zverejniť</button>`}<button class="btn wide" data-status="removed" data-id="${esc(x.id)}">Odobrať</button>`
        :currentUser?'<label class="label" for="ldMessage">Správa predajcovi</label><textarea class="field" id="ldMessage" rows="4" maxlength="5000" placeholder="Dobrý deň, mám záujem o vozidlo…"></textarea><button class="btn primary wide" data-ld="send">Odoslať správu</button>'
        :'<button class="btn primary wide" data-ld="login">Prihlásiť sa a napísať predajcovi</button>'}</div></aside></div>`;
    if(typed&&document.querySelector('#ldMessage'))document.querySelector('#ldMessage').value=typed;
    showShot(Math.min(shot,imgs.length-1));
  }
  detailEl.addEventListener('click',async e=>{
    const step=e.target.closest('[data-step]'), thumb=e.target.closest('[data-shot]'), btn=e.target.closest('[data-ld]'), act=btn?.dataset.ld;
    if(step)showShot(shot+Number(step.dataset.step));
    else if(thumb)showShot(Number(thumb.dataset.shot));
    else if(act==='full')openFull();
    else if(act==='back'){if(fromApp)history.back();else window.go('market')}
    else if(act==='login')showAuth('Na kontaktovanie predajcu sa prihlás.');
    else if(act==='share'){try{await navigator.clipboard.writeText(location.href);toast('Odkaz na inzerát je skopírovaný.')}catch{prompt('Odkaz na inzerát:',location.href)}}
    else if(act==='send'){btn.disabled=true;try{activeConversation=must(await client.rpc('send_message',{p_body:document.querySelector('#ldMessage').value,p_listing:detailId}));window.go('messages');await loadMessages();toast('Správa je odoslaná.')}catch(err){say(err.message);btn.disabled=false}}
  });
  document.addEventListener('keydown',e=>{
    if(!detailId||!detailRow||e.target.matches?.('input,textarea,select'))return;
    if(e.key==='ArrowLeft')showShot(shot-1);else if(e.key==='ArrowRight')showShot(shot+1);else if(e.key==='Escape')closeFull();
  });
  addEventListener('popstate',e=>{
    closeFull();const id=urlListing();
    if(id)openListing(id,false);
    else{detailId=null;detailRow=null;fromApp=false;goPage(e.state?.page&&e.state.page!=='detail'?e.state.page:'market');scrollTo(0,e.state?.y||0)}
  });
  async function changeStatus(id,status){
    const x=findListing(id)||detailRow;
    must(await client.rpc('set_listing_status',{p_id:id,p_status:status}));
    if(status==='removed'&&x)await dropPhotos(x.image_urls||[]);
    if(status==='removed'&&detailId)go('ads');
    await refreshMarket();await loadDetail();
    toast({sold:'Inzerát je označený ako predaný.',removed:'Inzerát bol odobratý.',active:'Inzerát je znova zverejnený.'}[status]);
  }
  async function toggleFavorite(id){
    if(!currentUser){showAuth('Na ukladanie obľúbených sa prihlás.');return}
    must(favIds.has(id)?await client.from('favorites').delete().eq('listing_id',id).eq('user_id',currentUser.id):await client.from('favorites').insert({listing_id:id}));
    await loadOwn();renderMarket();if(detailId)renderDetail();
  }
  document.addEventListener('click',e=>{
    const fav=e.target.closest('[data-live-fav]'), edit=e.target.closest('[data-edit]'), st=e.target.closest('[data-status][data-id]'), open=e.target.closest('[data-open]');
    if(fav)toggleFavorite(fav.dataset.liveFav).catch(err=>say(err.message));
    else if(edit)openListingForm(findListing(edit.dataset.edit)||detailRow);
    else if(st){const run=()=>changeStatus(st.dataset.id,st.dataset.status).catch(err=>say(err.message));
      if(st.dataset.status==='removed')openModal('Odobrať inzerát?','<p>Inzerát aj jeho fotografie sa natrvalo odstránia z ponuky.</p>',[['Zrušiť',closeModal,'btn'],['Odobrať',()=>{closeModal();run()},'btn primary']]);else run()}
    else if(open){if(e.metaKey||e.ctrlKey||e.shiftKey)return;e.preventDefault();openListing(open.dataset.open)}
  });

  async function loadMessages(selectedId=activeConversation){
    const threads=document.querySelector('.threads'), chat=document.querySelector('#chat');
    if(!threads||!chat)return;
    if(!currentUser){threads.innerHTML='';chat.innerHTML=empty('Po prihlásení tu uvidíš svoje správy.');return}
    try{
      const list=must(await client.rpc('my_conversations'))||[];
      const typed=document.querySelector('#chatInput')?.value||'', before=activeConversation;
      const conv=list.find(c=>c.id===selectedId)||list[0];
      activeConversation=conv?.id||null;
      threads.innerHTML=list.map(c=>`<button class="thread ${c.id===activeConversation?'active':''}" data-thread="${esc(c.id)}">${esc(c.listing_title)} · ${esc(c.other_name)}</button>`).join('')||empty('Zatiaľ nemáš správy.');
      threads.querySelectorAll('[data-thread]').forEach(b=>b.onclick=()=>loadMessages(b.dataset.thread));
      chat.innerHTML=conv?`${conv.messages.map(m=>`<div class="bubble ${m.sender_id===currentUser.id?'mine':''}">${esc(m.body)}<small style="display:block;opacity:.6;margin-top:6px">${new Date(m.created_at).toLocaleString('sk-SK')}</small></div>`).join('')}<div class="chatform"><input class="field" id="chatInput" maxlength="5000" placeholder="Napíš odpoveď…"><button class="btn primary" id="sendMessage">Poslať</button></div>`:empty('Predajcovi môžeš napísať priamo zo stránky inzerátu.');
      const input=document.querySelector('#chatInput');
      if(input){if(before===activeConversation)input.value=typed;input.onkeydown=e=>{if(e.key==='Enter')sendActiveMessage()}}
    }catch(e){console.error(e);say('Správy sa nepodarilo načítať: '+e.message)}
  }
  let sending=false;
  async function sendActiveMessage(){
    const input=document.querySelector('#chatInput');
    if(sending||!input?.value.trim()||!activeConversation)return;
    sending=true;
    try{must(await client.rpc('send_message',{p_body:input.value,p_conversation:activeConversation}));input.value='';await loadMessages()}catch(e){say(e.message)}finally{sending=false}
  }
  async function startRealtime(){
    if(realtimeChannel)await client.removeChannel(realtimeChannel);
    realtimeChannel=client.channel(`user-messages-${currentUser.id}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},payload=>{if(payload.new.sender_id!==currentUser?.id){loadMessages();toast('Máš novú správu.')}}).subscribe();
  }
  authBtn.onclick=async()=>{if(currentUser){await client.auth.signOut();toast('Odhlásenie prebehlo.')}else showAuth()};
  let sessionKey;
  async function onSession(session){
    const key=session?.user?.id||'guest';
    currentUser=session?.user||null;
    if(key===sessionKey)return; // token refresh or tab focus: nothing changed
    sessionKey=key;activeConversation=null;
    authBtn.innerHTML=currentUser?'Odhlásiť sa':'Prihlásiť sa<span class="as-long"> / Registrácia</span>';authBtn.classList.toggle('out',!!currentUser);
    const st=document.querySelector('.as-status');st.classList.toggle('live',!!currentUser);st.querySelector('span').textContent=currentUser?currentUser.email:'Neprihlásený';
    if(!currentUser){
      if(realtimeChannel){client.removeChannel(realtimeChannel);realtimeChannel=null}
      setUserLabel('');state.plan='free';window.renderPlans();window.renderCourses();
      await refreshMarket();await loadMessages();return;
    }
    hideAuth();
    for(const [label,step] of [['profil',()=>loadProfile(currentUser)],['balíky',loadEntitlements],['inzeráty',refreshMarket],['checklisty',loadRemoteChecklists],['správy',()=>loadMessages()],['upozornenia',startRealtime]]){try{await step()}catch(e){console.error('AUTOSPEKT '+label+':',e);say('Nepodarilo sa načítať '+label+': '+(e.message||e))}}
  }
  // Opened from the "forgotten password" e-mail: let the user choose a new password
  function showNewPassword(){
    openModal('Nové heslo','<label class="label" for="asNewPassword">Zadaj nové heslo (aspoň 8 znakov)</label><input class="field" id="asNewPassword" type="password" autocomplete="new-password" minlength="8"><p class="hint" id="asNewPasswordMsg" role="alert"></p>',[['Zrušiť',closeModal,'btn'],['Uložiť heslo',async()=>{
      const msg=document.querySelector('#asNewPasswordMsg'), password=document.querySelector('#asNewPassword').value;
      if(password.length<8){msg.textContent='Heslo musí mať aspoň 8 znakov.';return}
      const {error}=await client.auth.updateUser({password});
      if(error)msg.textContent=error.message;else{closeModal();toast('Nové heslo je uložené.')}
    },'btn primary']]);
  }
  client.auth.onAuthStateChange((_event,session)=>{if(_event==='PASSWORD_RECOVERY')setTimeout(showNewPassword,300);setTimeout(()=>onSession(session).catch(e=>say('Chyba účtu: '+e.message)),0)});

  // Intercept prototype-only actions so production requests never fall back to local demo writes.
  document.addEventListener('click',e=>{
    const plan=e.target.closest('[data-plan]');
    if(plan){e.preventDefault();e.stopImmediatePropagation();const product=plan.dataset.plan;if(product==='free'||plan.textContent.includes('aktuálny balík'))return;const productId=product==='full'?'complete':product;api('create-checkout',{method:'POST',body:JSON.stringify({product:productId})}).then(x=>location.assign(x.url)).catch(err=>toast(err.message));return;}
    const newAd=e.target.closest('[data-action="newAd"]');
    if(newAd){e.preventDefault();e.stopImmediatePropagation();openListingForm();return;}
    const lookup=e.target.closest('#lookupVehicle,[data-action="vin"]');
    if(lookup){e.preventDefault();e.stopImmediatePropagation();go('checklist');setTimeout(async()=>{const vin=document.querySelector('[data-check="vin"]')?.value||'',plate=document.querySelector('[data-check="plate"]')?.value||'';if(!vin&&!plate){document.querySelector('[data-check="vin"]')?.focus();toast('Zadaj VIN alebo EČV a spusti overenie znova.');return}try{const data=await api('vehicle-lookup',{method:'POST',body:JSON.stringify({vin,plate,country:'SK'})});openModal('Výsledok overenia',`<pre style="white-space:pre-wrap;max-height:55vh;overflow:auto;font-size:11px;color:#3c464d">${esc(JSON.stringify(data.result,null,2))}</pre><div class="notice">Zdroj: ${esc(data.source)} · ${new Date(data.checkedAt).toLocaleString('sk-SK')}<br>${esc(data.disclaimer)}</div>`,[['Zavrieť',closeModal,'btn primary']])}catch(err){openModal('Overenie vozidla',`<div class="notice">${esc(err.message)}</div><p class="hint">Slovenské registre sprístupňujú citlivé údaje len v rozsahu povolenom zdrojom. Nejde o výsledok overenia, kým nie je pripojený licencovaný poskytovateľ.</p>`,[['Zavrieť',closeModal,'btn primary']])}},40);return;}
    if(e.target.closest('#sendMessage')){e.preventDefault();e.stopImmediatePropagation();sendActiveMessage();}
  },true);

  document.querySelector('#globalSearch')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopImmediatePropagation();searchText=e.target.value.trim();go('market');refreshMarket()}},true);
  document.querySelector('#saveProfile')?.addEventListener('click',async()=>{if(!currentUser)return;const profile={id:currentUser.id,display_name:document.querySelector('#profileName').value.trim(),email:document.querySelector('#profileEmail').value.trim(),city:document.querySelector('#profileLocation').value.trim()};const {error}=await client.from('profiles').upsert(profile);if(error)toast('Profil sa neuložil: '+error.message)},true);
  document.querySelector('#finishChecklist')?.addEventListener('click',()=>setTimeout(async()=>{if(!currentUser)return;try{const records=JSON.parse(localStorage.getItem('autospekt_check_records_v1')||'[]');const latest=records.reduce((best,item)=>!best||String(item.updatedAt||'')>String(best.updatedAt||'')?item:best,null);if(!latest)return;const photoPaths={};for(const [group,images] of Object.entries(latest.photos||{})){photoPaths[group]=[];for(let i=0;i<images.length;i++){const blob=await(await fetch(images[i])).blob();const ext=blob.type==='image/png'?'png':'jpg';const path=`${currentUser.id}/${latest.id}/${group.replace(/[^a-zA-Z0-9_-]/g,'_')}-${i}.${ext}`;const{error:uploadError}=await client.storage.from('checklist-photos').upload(path,blob,{upsert:true,contentType:blob.type||'image/jpeg'});if(uploadError)throw uploadError;photoPaths[group].push(path)}}const payload={...latest,photos:{},photo_paths:photoPaths,local_id:latest.id};const {data:old}=await client.from('checklists').select('id').eq('user_id',currentUser.id).filter('payload->>local_id','eq',String(latest.id)).maybeSingle();const row={user_id:currentUser.id,title:latest.title||'Kontrola vozidla',vin:latest.vin||null,plate:latest.plate||null,payload};const res=old?await client.from('checklists').update(row).eq('id',old.id):await client.from('checklists').insert(row);if(res.error)throw res.error;toast('Checklist a fotografie uložené v účte.')}catch(e){toast('Checklist sa do databázy neuložil: '+e.message)}},100));

  if(urlListing())openListing(urlListing(),false);
  const params=new URLSearchParams(location.search);
  if(params.get('payment')==='success')setTimeout(async()=>{try{await loadEntitlements();toast('Platba potvrdená. Prístup bol aktualizovaný cez Stripe webhook.')}catch{}history.replaceState({},'',location.pathname)},1000);
  if(params.get('renew')&&/^[0-9a-f-]{36}$/i.test(params.get('renew'))){const renewId=params.get('renew');const tryRenew=async()=>{const {data:s}=await client.auth.getSession();if(!s.session){showAuth('Prihlás sa a inzerát sa obnoví automaticky.');return}const {data,error}=await client.rpc('renew_listing',{p_id:renewId});history.replaceState({},'',location.pathname);if(error)say(error.message);else{toast('Inzerát obnovený do '+new Date(data).toLocaleDateString('sk-SK')+'.');refreshMarket()}};client.auth.onAuthStateChange((ev)=>{if(ev==='SIGNED_IN'&&location.search.includes('renew='))setTimeout(tryRenew,500)});setTimeout(tryRenew,1200);}
  if(params.get('payment')==='cancelled')setTimeout(()=>{toast('Platba bola zrušená.');history.replaceState({},'',location.pathname)},500);
})();
