(() => {
  const cfg = window.AUTOSPEKT_CONFIG || {};
  const configured = Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase?.createClient);
  const app = document.querySelector('.app');
  const esc = (s='') => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const authToken = async () => (await client.auth.getSession()).data.session?.access_token || '';
  const api = async (path, options={}) => {
    const token = await authToken();
    let response;
    try { response = await fetch(`/api/${path}`, { ...options, headers:{'content-type':'application/json', ...(token?{authorization:`Bearer ${token}`}:{}) , ...(options.headers||{})} }); }
    catch { throw Object.assign(new Error('Spojenie sa nepodarilo. Skontroluj internet a skús to znova.'), { status: 0 }); }
    const data = await response.json().catch(()=>null);
    if (!response.ok || !data) throw Object.assign(new Error(data?.error || 'Služba je dočasne nedostupná.'), { status: response.status, code: data?.code });
    return data;
  };
  const style = document.createElement('style');
  style.textContent = `
    .as-overlay{position:fixed;z-index:1000;inset:0;display:grid;place-items:center;background:#1b2226b3;padding:16px;overflow:auto}.as-auth{width:min(440px,100%);border:1px solid #d2d3d4;border-radius:18px;background:#fff;padding:24px 26px;box-shadow:0 25px 90px #0009;position:relative}.as-auth h2{font:800 24px Manrope;margin:12px 0 4px}.as-auth p{color:#59646c;line-height:1.55;margin:4px 0 8px}.as-auth .field{margin:5px 0 4px}.as-auth .label{margin-top:10px}.as-auth .btn.primary{width:100%;padding:13px;margin-top:12px;font-size:14px}.as-x{position:absolute;right:12px;top:10px;border:0;background:none;font-size:26px;color:#59646c;line-height:1}.as-brand{display:flex;align-items:center;gap:8px;font:800 18px Manrope}.as-brand svg{width:44px;height:29px}.as-brand em{font-style:normal;color:var(--orange)}.as-links{display:flex;justify-content:space-between;gap:10px;margin-top:12px;flex-wrap:wrap}
    .as-market-actions{display:flex;gap:7px;margin-top:10px;flex-wrap:wrap}.as-market-actions .btn{font-size:11px;padding:8px}.as-photo-input{margin:8px 0 12px}
    .as-authbtn{border:0;border-radius:999px;padding:10px 16px;background:linear-gradient(100deg,#cf5a00,#e86900);color:#fff;font-weight:800;font-size:13px;white-space:nowrap;cursor:pointer}
    .topbar .search{flex:0 1 535px;min-width:0}
    @media(max-width:800px){.topbar{gap:10px}.topbar .search{flex:1 1 0;width:auto}.topright{gap:8px;flex:none}#userNameTop{display:none}.pagehead{flex-wrap:wrap;gap:12px}}
    @media(max-width:480px){.search input{padding:0 10px 0 40px}.usercircle{width:34px;height:34px}.as-authbtn{padding:9px 12px;font-size:12px}}
  `;
  document.head.append(style);
  const authBtn = document.createElement('button');
  authBtn.type = 'button';
  authBtn.className = 'as-authbtn guest-only';
  authBtn.textContent = 'Prihlásiť sa';
  document.querySelector('.topright')?.prepend(authBtn);
  const setUserLabel = (name) => {
    const top = document.querySelector('#userNameTop'); if (top) top.textContent = name || '';
    const ini = document.querySelector('#userInitials');
    if (ini) ini.textContent = name ? name.split(/[\s@.]+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('') : '?';
  };

  if (!configured) {
    // Without the database nobody can sign in: never show technical errors, offer the launch notice instead.
    window.showAuth = () => openWaitlist('general', 'Registráciu práve spúšťame. Nechaj nám e-mail a ozveme sa, keď bude všetko pripravené.');
    authBtn.onclick = () => window.showAuth();
    window.AUTOSPEKT_LIVE = false;
    window.setAuthUser(null);
    return;
  }

  const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession:true, autoRefreshToken:true, detectSessionInUrl:true },
    realtime: { params:{ eventsPerSecond:5 } },
  });
  window.AUTOSPEKT_SUPABASE = client;
  window.AUTOSPEKT_LIVE = true;
  let currentUser = null, activeConversation = null, realtimeChannel = null, afterLogin = null;
  window.joinWaitlist = async (email, product) => {
    const { error } = await client.from('launch_waitlist').insert({ email, product: product || 'general', consent: true });
    if (error && error.code !== '23505') throw error; // already on the list is fine
  };

  // Supabase answers in English; people get a clear Slovak sentence instead.
  const authError = e => {
    const m = String(e?.message || e || '').toLowerCase();
    if (m.includes('invalid login')) return 'Nesprávny e-mail alebo heslo.';
    if (m.includes('email not confirmed')) return 'E-mail ešte nie je potvrdený. Klikni na odkaz, ktorý sme ti poslali.';
    if (m.includes('already registered') || m.includes('already been registered')) return 'Účet s týmto e-mailom už existuje. Prihlás sa alebo si obnov heslo.';
    if (m.includes('password') && (m.includes('6') || m.includes('8') || m.includes('weak') || m.includes('short'))) return 'Heslo je príliš slabé. Použi aspoň 8 znakov.';
    if (m.includes('rate limit') || m.includes('too many') || m.includes('security purposes')) return 'Príliš veľa pokusov. Počkaj chvíľu a skús to znova.';
    if (m.includes('invalid') && m.includes('email')) return 'Zadaj platný e-mail.';
    if (m.includes('fetch') || m.includes('network')) return 'Spojenie sa nepodarilo. Skontroluj internet a skús to znova.';
    return 'Niečo sa nepodarilo. Skús to prosím znova o chvíľu.';
  };
  function showAuth(message='', mode='login', after=null) {
    if (after) afterLogin = after;
    if (currentUser) { if (afterLogin) { const run = afterLogin; afterLogin = null; run(); } return; }
    hideAuth();
    const overlay = document.createElement('div'); overlay.className = 'as-overlay';
    overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-labelledby','asTitle');
    const draw = (m, note=message) => {
      const signup = m === 'signup', forgot = m === 'forgot';
      overlay.innerHTML = `<section class="as-auth"><button class="as-x" data-as="close" aria-label="Zavrieť">×</button><div class="as-brand"><svg aria-hidden="true"><use href="#logo"/></svg><span>AUTO<em>SPEKT</em></span></div>
        ${forgot ? '' : `<div class="auth-tabs" role="tablist"><button role="tab" class="${signup?'':'on'}" aria-selected="${!signup}" data-as="login">Prihlásenie</button><button role="tab" class="${signup?'on':''}" aria-selected="${signup}" data-as="signup">Registrácia</button></div>`}
        <h2 id="asTitle">${forgot ? 'Obnova hesla' : signup ? 'Vytvor si účet zadarmo' : 'Vitaj späť'}</h2><p>${esc(note || (forgot ? 'Pošleme ti e-mail s odkazom na nastavenie nového hesla.' : signup ? 'Marketplace, vlastné inzeráty, správy a obľúbené autá. Bez platby.' : 'Prihlás sa do svojho účtu.'))}</p>
        <form novalidate>${signup ? '<label class="label" for="asName">Meno</label><input class="field" id="asName" autocomplete="name" maxlength="80" placeholder="Ako ťa máme oslovovať">' : ''}
        <label class="label" for="asEmail">E-mail</label><input class="field" id="asEmail" type="email" autocomplete="email" required placeholder="meno@email.sk">
        ${forgot ? '' : `<label class="label" for="asPassword">Heslo</label><input class="field" id="asPassword" type="password" autocomplete="${signup?'new-password':'current-password'}" required minlength="8" placeholder="${signup?'Aspoň 8 znakov':'Tvoje heslo'}">`}
        ${signup ? '<label class="as-consent"><input type="checkbox" id="asTerms"> <span>Súhlasím s <a href="/obchodne-podmienky" target="_blank">obchodnými podmienkami</a> a beriem na vedomie <a href="/ochrana-osobnych-udajov" target="_blank">zásady ochrany osobných údajov</a>.</span></label>' : ''}
        <p class="as-msg" role="alert" id="asMsg"></p><button class="btn primary" type="submit">${forgot ? 'Poslať odkaz' : signup ? 'Vytvoriť účet' : 'Prihlásiť sa'}</button></form>
        <div class="as-links">${forgot ? '<button class="textlink" data-as="login">‹ Späť na prihlásenie</button>' : signup ? '<span></span>' : '<button class="textlink" data-as="forgot">Zabudnuté heslo?</button>'}<button class="textlink" data-as="close" style="color:#59646c">Pokračovať bez prihlásenia</button></div></section>`;
      const msg = overlay.querySelector('#asMsg'), say = (t, ok) => { msg.className = 'as-msg ' + (ok ? 'ok' : 'err'); msg.textContent = t; };
      const btn = overlay.querySelector('form .btn.primary');
      overlay.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const email = overlay.querySelector('#asEmail').value.trim(), password = overlay.querySelector('#asPassword')?.value || '';
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return say('Zadaj platný e-mail.');
        if (!forgot && password.length < (signup ? 8 : 1)) return say(signup ? 'Heslo musí mať aspoň 8 znakov.' : 'Zadaj heslo.');
        if (signup && !overlay.querySelector('#asTerms').checked) return say('Na vytvorenie účtu potrebujeme tvoj súhlas s obchodnými podmienkami.');
        btn.disabled = true;
        try {
          if (forgot) {
            const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/nastavenia` });
            if (error) throw error;
            say('Ak k tomuto e-mailu existuje účet, poslali sme naň odkaz na nové heslo. Skontroluj aj priečinok spam.', true);
          } else if (signup) {
            const name = overlay.querySelector('#asName').value.trim() || email.split('@')[0];
            const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/prehlad`, data: { display_name: name, terms_accepted_at: new Date().toISOString() } } });
            if (error) throw error;
            if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('already registered');
            if (data.session) { hideAuth(); toast('Účet je vytvorený. Vitaj!'); }
            else say('Skoro hotovo! Poslali sme ti e-mail s odkazom na potvrdenie registrácie.', true);
          } else {
            const { error } = await client.auth.signInWithPassword({ email, password });
            if (error) throw error;
            hideAuth();
          }
        } catch (err) { console.warn('AUTOSPEKT prihlásenie:', err); say(authError(err)); }
        finally { btn.disabled = false; }
      };
      setTimeout(() => overlay.querySelector('#asName,#asEmail')?.focus(), 30);
    };
    overlay.addEventListener('click', e => {
      const a = e.target.closest('[data-as]');
      if (e.target === overlay || a?.dataset.as === 'close') { afterLogin = null; hideAuth(); return; }
      if (a) { e.preventDefault(); draw(a.dataset.as, ''); }
    });
    overlay.addEventListener('keydown', e => { if (e.key === 'Escape') { afterLogin = null; hideAuth(); } });
    document.body.append(overlay);
    draw(mode === 'signup' ? 'signup' : mode === 'forgot' ? 'forgot' : 'login');
    if (app) app.inert = true;
  }
  function hideAuth(){document.querySelector('.as-overlay')?.remove();if(app)app.inert=false}
  window.showAuth = showAuth;
  authBtn.onclick = () => showAuth();
  document.querySelector('#logoutBtn')?.addEventListener('click', async () => { await client.auth.signOut(); toast('Bol si odhlásený.'); });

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

  const adsPage=document.querySelector('#ads');
  // Guests keep favourites in this browser; after sign-in they are moved to the account.
  const GUEST_FAV='autospekt_guest_favs';
  const guestFavs=()=>{try{return JSON.parse(localStorage.getItem(GUEST_FAV)||'[]').filter(id=>/^[0-9a-f-]{36}$/i.test(id))}catch{return []}};
  let marketState='loading';
  const spinner=t=>`<div class="loading-box"><span class="spinner"></span>${t}</div>`;
  const fmtKm=n=>n==null?'—':Number(n).toLocaleString('sk-SK')+' km';
  function card(x,own=false){
    const st=statusOf(x), fav=favIds.has(x.id);
    return `<article class="ad" data-open="${esc(x.id)}"><div class="ad-photo" style="background-image:url('${esc(x.image_urls?.[0]||FALLBACK_IMG)}')"></div>${own?`<span class="adtag" style="background:${st==='active'?'#0f9d49':'#59636b'}">${esc(STATUS[st]||st)}</span>`:x.academy_priority?'<span class="adtag">★ ČLEN AKADÉMIE</span>':''}${own?'':`<button class="favbtn ${fav?'on':''}" data-live-fav="${esc(x.id)}" aria-pressed="${fav}" aria-label="${fav?'Odobrať z obľúbených':'Pridať do obľúbených'}">${fav?'♥':'♡'}</button>`}<div class="ad-body"><h3><a href="/marketplace?inzerat=${esc(x.id)}">${esc(x.title)}</a></h3><div class="hint">${esc(x.year||'—')} · ${fmtKm(x.mileage_km)} · ${esc(x.city||'Slovensko')}</div><div class="ad-bottom"><span class="price">${Number(x.price_eur).toLocaleString('sk-SK')} €</span><span class="views">${esc(x.fuel||'')}</span></div>${own?`<div class="as-market-actions"><button class="btn small" data-edit="${esc(x.id)}">Upraviť</button>${st==='active'?`<button class="btn small" data-status="sold" data-id="${esc(x.id)}">Predané</button>`:`<button class="btn primary small" data-status="active" data-id="${esc(x.id)}">Znova zverejniť</button>`}<button class="btn small" data-status="removed" data-id="${esc(x.id)}">Odobrať</button></div>`:''}</div></article>`;
  }
  const fill=(id,html)=>{const el=document.querySelector('#'+id);if(el)el.innerHTML=html};
  const empty=t=>`<div class="empty">${t}</div>`;
  const makeOf=x=>(x.make||String(x.title||'').split(/\s+/)[0]||'').trim();
  const val=id=>document.querySelector('#'+id)?.value.trim()||'';
  function setOptions(id,values){const el=document.querySelector('#'+id);if(!el)return;const cur=el.value,first=el.options[0].outerHTML;el.innerHTML=first+[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'sk')).map(v=>`<option>${esc(v)}</option>`).join('');el.value=cur;if(el.value!==cur)el.value=''}
  function filtered(){
    const words=searchText.toLocaleLowerCase('sk').split(/\s+/).filter(Boolean), make=val('fMake'), fuel=val('fFuel'), city=val('fCity');
    const num=id=>{const v=val(id);return v===''?null:Number(v)}, pf=num('fPriceFrom'), pt=num('fPriceTo'), yf=num('fYearFrom'), yt=num('fYearTo');
    const list=market.filter(x=>{const hay=[x.title,x.make,x.model,x.city,x.fuel,x.description].join(' ').toLocaleLowerCase('sk');
      return words.every(w=>hay.includes(w))&&(!make||makeOf(x)===make)&&(!fuel||x.fuel===fuel)&&(!city||x.city===city)&&(pf==null||Number(x.price_eur)>=pf)&&(pt==null||Number(x.price_eur)<=pt)&&(yf==null||(x.year&&x.year>=yf))&&(yt==null||(x.year&&x.year<=yt))});
    const sort=val('fSort'), by={new:(a,b)=>new Date(b.created_at)-new Date(a.created_at),price_asc:(a,b)=>a.price_eur-b.price_eur,price_desc:(a,b)=>b.price_eur-a.price_eur,km_asc:(a,b)=>(a.mileage_km??1e12)-(b.mileage_km??1e12),year_desc:(a,b)=>(b.year||0)-(a.year||0)}[sort];
    return by?list.sort(by):list;
  }
  function renderMarket(){
    const loading=marketState==='loading', failed=marketState==='error';
    const none=failed?empty('Ponuku sa teraz nepodarilo načítať. <button class="textlink inline" data-retry-market>Skúsiť znova</button>'):empty('Zatiaľ tu nie sú žiadne inzeráty. Pridaj prvý.');
    const latest=[...market].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,4);
    ['homeAds','landingAds'].forEach(id=>fill(id,loading?spinner('Načítavam inzeráty…'):latest.map(x=>card(x)).join('')||none));
    setOptions('fMake',market.map(makeOf));setOptions('fCity',market.map(x=>x.city));
    const list=filtered(), active=searchText||[...document.querySelectorAll('#marketFilters input,#marketFilters select')].some(el=>el.id!=='fSort'&&el.value);
    fill('marketAds',loading?spinner('Načítavam ponuku vozidiel…'):list.map(x=>card(x)).join('')||(market.length?empty('Filtrom nezodpovedá žiadny inzerát. <button class="textlink inline" data-clear-filters>Zrušiť filtre</button>'):none));
    const info=document.querySelector('#marketInfo');if(info)info.textContent=loading?'Načítavam…':`${list.length} ${list.length===1?'vozidlo':list.length>=2&&list.length<=4?'vozidlá':'vozidiel'}${active?' podľa tvojho výberu':' v ponuke'}${searchText?` · hľadanie: „${searchText}“`:''}`;
    fill('allAds',mine.map(x=>card(x,true)).join('')||empty('Zatiaľ nemáš vlastný inzerát. <button class="textlink inline" data-action="newAd">Pridať prvý inzerát</button>'));
    const favInfo=document.querySelector('#favInfo');if(favInfo)favInfo.textContent=currentUser?'Vozidlá, ku ktorým sa chceš vrátiť.':'Bez prihlásenia sa obľúbené ukladajú len v tomto prehliadači. Po prihlásení ich presunieme do účtu.';
    fill('favoriteAds',loading&&favIds.size?spinner('Načítavam…'):favRows.map(x=>card(x)).join('')||empty('Zatiaľ nemáš obľúbené vozidlá. Klikni na ♡ pri inzeráte, ktorý ťa zaujal.'));
  }
  document.querySelector('#marketFilters')?.addEventListener('input',()=>renderMarket());
  document.querySelector('#marketFilters')?.addEventListener('change',()=>renderMarket());
  document.querySelector('#marketFilters')?.addEventListener('reset',()=>setTimeout(()=>{searchText='';const g=document.querySelector('#globalSearch');if(g)g.value='';renderMarket()},0));
  document.addEventListener('click',e=>{if(e.target.closest('[data-clear-filters]'))document.querySelector('#marketFilters').reset();if(e.target.closest('[data-retry-market]')){marketState='loading';renderMarket();refreshMarket()}});
  // The prototype's garage and boost pages read state.ads, so give them real own listings instead of sample cars
  window.renderAds=()=>{renderMarket();window.renderBoost()};
  window.renderBoost=()=>{
    const live=mine.filter(isLive), boosted=live.filter(x=>x.boost_until&&new Date(x.boost_until)>new Date());
    const member=document.querySelector('#boost .kpi b');if(member)member.textContent=state.plan==='free'?'NEAKTÍVNE':'AKTÍVNE';
    document.querySelector('#academyAdCount').textContent=live.filter(x=>x.academy_priority).length;
    document.querySelector('#boostCount').textContent=boosted.length;
    fill('boostList',live.map(x=>`<div class="listrow"><div class="listicon">🚘</div><div class="listmain"><b>${esc(x.title)}</b><small>${boosted.includes(x)?'Topované':x.academy_priority?'Prednosť vďaka balíku Akadémie':'Bežný inzerát'}</small></div></div>`).join('')||empty('Zatiaľ nemáš aktívny inzerát.'));
  };
  function syncGarage(){
    state.ads=mine.map(x=>({id:x.id,title:esc(x.title),price:x.price_eur,year:x.year,km:x.mileage_km,academy:x.academy_priority,boost:false,owner:'user',img:x.image_urls?.[0]||FALLBACK_IMG}));
    window.renderVehicles();
  }

  async function loadMarket(){
    market=must(await client.from('listings').select(FIELDS).eq('status','active').gt('expires_at',new Date().toISOString()).order('academy_priority',{ascending:false}).order('created_at',{ascending:false}).limit(300))||[];
  }
  async function loadOwn(){
    if(!currentUser){mine=[];const ids=guestFavs();favIds=new Set(ids);favRows=ids.map(id=>market.find(x=>x.id===id)).filter(Boolean);return}
    const [own,favs]=await Promise.all([
      client.from('listings').select(FIELDS).eq('seller_id',currentUser.id).neq('status','removed').order('created_at',{ascending:false}).limit(200),
      client.from('favorites').select(`listing_id,listings(${FIELDS})`).order('created_at',{ascending:false}).limit(200),
    ]);
    mine=must(own)||[];
    favRows=(must(favs)||[]).map(f=>f.listings).filter(x=>x&&isLive(x));
    favIds=new Set((favs.data||[]).map(f=>f.listing_id));
  }
  async function syncGuestFavorites(){
    const ids=guestFavs().filter(id=>!favIds.has(id));
    if(!ids.length){localStorage.removeItem(GUEST_FAV);return}
    const {error}=await client.from('favorites').insert(ids.map(listing_id=>({listing_id})));
    if(!error){localStorage.removeItem(GUEST_FAV);await loadOwn();toast('Obľúbené autá z prehliadača sú teraz v tvojom účte.')}
  }
  async function refreshMarket(){
    try{await loadMarket();marketState='ready'}
    catch(e){console.error('AUTOSPEKT inzeráty:',e);marketState='error'}
    try{await loadOwn()}catch(e){console.error('AUTOSPEKT moje inzeráty:',e)}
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
  window.openListingFromUrl=id=>{closeFull();if(UUID.test(id||''))openListing(id,false);else goPage('market',{push:false})};
  async function openListing(id,push=true){
    if(push){history.pushState({page:'detail'},'',`/marketplace?inzerat=${encodeURIComponent(id)}`);fromApp=true}
    goPage('detail');detailId=id;shot=0;detailRow=findListing(id)||null;renderDetail(!detailRow);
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
      <aside class="ld-side"><div class="ld-box">${st!=='active'?`<span class="pill">${esc(STATUS[st]||st)}</span>`:x.academy_priority?'<span class="pill">★ ČLEN AKADÉMIE</span>':''}<h1>${esc(x.title)}</h1><div class="hint">${[x.year,x.mileage_km==null?'':Number(x.mileage_km).toLocaleString('sk-SK')+' km',x.fuel,x.city].filter(Boolean).map(esc).join(' · ')}</div><div class="ld-price">${Number(x.price_eur).toLocaleString('sk-SK')} €</div>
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
  async function changeStatus(id,status){
    const x=findListing(id)||detailRow;
    must(await client.rpc('set_listing_status',{p_id:id,p_status:status}));
    if(status==='removed'&&x)await dropPhotos(x.image_urls||[]);
    if(status==='removed'&&detailId)go('ads');
    await refreshMarket();await loadDetail();
    toast({sold:'Inzerát je označený ako predaný.',removed:'Inzerát bol odobratý.',active:'Inzerát je znova zverejnený.'}[status]);
  }
  async function toggleFavorite(id){
    if(!currentUser){const ids=guestFavs(),on=ids.includes(id);localStorage.setItem(GUEST_FAV,JSON.stringify(on?ids.filter(x=>x!==id):[...ids,id]));await loadOwn();renderMarket();if(detailId)renderDetail();toast(on?'Odobrané z obľúbených.':'Uložené do obľúbených v tomto prehliadači.');return}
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
    realtimeChannel=client.channel(`user-messages-${currentUser.id}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},payload=>{if(payload.new.sender_id!==currentUser?.id){loadMessages();refreshUnread();toast('Máš novú správu.')}}).subscribe();
  }
  // Orange dot on the envelope: only real unread message notifications of the signed-in user
  async function refreshUnread(){
    const bell=document.querySelector('.bell');if(!bell)return;
    if(!currentUser){bell.classList.remove('has-unread');return}
    const {count,error}=await client.from('notifications').select('id',{count:'exact',head:true}).eq('kind','message').is('read_at',null);
    const n=error?0:count||0;bell.classList.toggle('has-unread',n>0);bell.setAttribute('aria-label',n?`Správy – ${n} neprečítané`:'Správy');
  }
  async function markMessagesRead(){
    if(!currentUser)return;
    await client.from('notifications').update({read_at:new Date().toISOString()}).eq('kind','message').is('read_at',null);
    refreshUnread();
  }
  const shown=window.onPageShown;
  window.onPageShown=(id,prev)=>{shown?.(id,prev);if(id==='messages')markMessagesRead();if(id!=='detail'&&detailId){detailId=null;detailRow=null;closeFull()}};
  let sessionKey;
  async function onSession(session){
    const key=session?.user?.id||'guest';
    currentUser=session?.user||null;
    if(key===sessionKey)return; // token refresh or tab focus: nothing changed
    const firstRun=sessionKey===undefined;
    sessionKey=key;activeConversation=null;
    if(!currentUser){
      if(realtimeChannel){client.removeChannel(realtimeChannel);realtimeChannel=null}
      setUserLabel('');state.plan='free';window.setAuthUser(null);window.renderPlans();window.renderCourses();refreshUnread();
      await refreshMarket();await loadMessages();return;
    }
    hideAuth();
    setUserLabel(currentUser.user_metadata?.display_name||currentUser.email?.split('@')[0]||'');
    window.setAuthUser(currentUser);window.renderPlans();
    for(const [label,step] of [['profil',()=>loadProfile(currentUser)],['balíky',loadEntitlements],['inzeráty',refreshMarket],['obľúbené',syncGuestFavorites],['checklisty',loadRemoteChecklists],['správy',()=>loadMessages()],['upozornenia',startRealtime],['notifikácie',refreshUnread]]){try{await step()}catch(e){console.error('AUTOSPEKT '+label+':',e)}}
    if(!firstRun&&!afterLogin)toast(`Vitaj, ${esc(state.profile.name||currentUser.email)}!`);
    if(afterLogin){const run=afterLogin;afterLogin=null;run()}
  }
  // Opened from the "forgotten password" e-mail: let the user choose a new password
  function showNewPassword(){
    openModal('Nastav si nové heslo','<label class="label" for="asNewPassword">Nové heslo (aspoň 8 znakov)</label><input class="field" id="asNewPassword" type="password" autocomplete="new-password" minlength="8"><p class="as-msg err" id="asNewPasswordMsg" role="alert"></p>',[['Zrušiť',closeModal,'btn'],['Uložiť heslo',async()=>{
      const msg=document.querySelector('#asNewPasswordMsg'), password=document.querySelector('#asNewPassword').value;
      if(password.length<8){msg.textContent='Heslo musí mať aspoň 8 znakov.';return}
      const {error}=await client.auth.updateUser({password});
      if(error)msg.textContent=authError(error);else{closeModal();toast('Nové heslo je uložené.')}
    },'btn primary']]);
  }
  client.auth.onAuthStateChange((_event,session)=>{if(_event==='PASSWORD_RECOVERY')setTimeout(showNewPassword,300);setTimeout(()=>onSession(session).catch(e=>console.error('AUTOSPEKT účet:',e)),0)});

  // Buying a one-time package: sign in first, then Stripe Checkout. If payments are not live yet, collect an e-mail instead of an error.
  window.startCheckout=plan=>{
    const product=plan==='full'?'complete':plan;
    if(!['buy','sell','complete'].includes(product))return;
    if(!currentUser){showAuth('Balík sa priradí k tvojmu účtu. Prihlás sa alebo si vytvor účet zadarmo – potom budeš pokračovať na platbu.','signup',()=>window.startCheckout(plan));return}
    toast('Presmerúvam na zabezpečenú platbu…');
    api('create-checkout',{method:'POST',body:JSON.stringify({product})}).then(x=>location.assign(x.url)).catch(err=>{
      if(err.status===401)showAuth('Prihlásenie vypršalo. Prihlás sa znova.','login',()=>window.startCheckout(plan));
      else if(err.status===0)toast('Spojenie sa nepodarilo. Skontroluj internet a skús to znova.');
      else if([503,404,200].includes(err.status))openWaitlist(plan);
      else openWaitlist(plan,'Platbu sa teraz nepodarilo spustiť. Skús to prosím o chvíľu znova, alebo nám nechaj e-mail a ozveme sa ti.');
    });
  };

  // Intercept prototype-only actions so production requests never fall back to local demo writes.
  document.addEventListener('click',e=>{
    const newAd=e.target.closest('[data-action="newAd"]');
    if(newAd){e.preventDefault();e.stopImmediatePropagation();closeModal();openListingForm();return;}
    if(e.target.closest('#sendMessage')){e.preventDefault();e.stopImmediatePropagation();sendActiveMessage();}
  },true);

  document.querySelector('#globalSearch')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopImmediatePropagation();searchText=e.target.value.trim();go('market');renderMarket()}},true);
  document.querySelector('#globalSearch')?.addEventListener('search',e=>{searchText=e.target.value.trim();renderMarket()});
  document.querySelector('#saveProfile')?.addEventListener('click',async()=>{if(!currentUser)return;const profile={id:currentUser.id,display_name:document.querySelector('#profileName').value.trim(),email:document.querySelector('#profileEmail').value.trim(),city:document.querySelector('#profileLocation').value.trim()};const {error}=await client.from('profiles').upsert(profile);if(error)toast('Profil sa nepodarilo uložiť. Skús to znova.');else setUserLabel(profile.display_name||currentUser.email)},true);
  document.querySelector('#finishChecklist')?.addEventListener('click',()=>setTimeout(async()=>{if(!currentUser)return;try{const records=JSON.parse(localStorage.getItem('autospekt_check_records_v1')||'[]');const latest=records.reduce((best,item)=>!best||String(item.updatedAt||'')>String(best.updatedAt||'')?item:best,null);if(!latest)return;const photoPaths={};for(const [group,images] of Object.entries(latest.photos||{})){photoPaths[group]=[];for(let i=0;i<images.length;i++){const blob=await(await fetch(images[i])).blob();const ext=blob.type==='image/png'?'png':'jpg';const path=`${currentUser.id}/${latest.id}/${group.replace(/[^a-zA-Z0-9_-]/g,'_')}-${i}.${ext}`;const{error:uploadError}=await client.storage.from('checklist-photos').upload(path,blob,{upsert:true,contentType:blob.type||'image/jpeg'});if(uploadError)throw uploadError;photoPaths[group].push(path)}}const payload={...latest,photos:{},photo_paths:photoPaths,local_id:latest.id};const {data:old}=await client.from('checklists').select('id').eq('user_id',currentUser.id).filter('payload->>local_id','eq',String(latest.id)).maybeSingle();const row={user_id:currentUser.id,title:latest.title||'Kontrola vozidla',vin:latest.vin||null,plate:latest.plate||null,payload};const res=old?await client.from('checklists').update(row).eq('id',old.id):await client.from('checklists').insert(row);if(res.error)throw res.error;toast('Protokol a fotografie sú uložené v tvojom účte.')}catch(e){console.error(e);toast('Protokol je uložený v prehliadači, do účtu sa ho teraz nepodarilo uložiť.')}},100));

  if(urlListing())openListing(urlListing(),false);
  else if(new URLSearchParams(location.search).has('inzerat'))goPage('market',{replace:true});
  const params=new URLSearchParams(location.search);
  if(params.get('payment')==='success')setTimeout(async()=>{history.replaceState(history.state,'',location.pathname);for(let i=0;i<6;i++){try{const p=await loadEntitlements();if(p.size){toast('Ďakujeme! Platba prebehla a balík je aktívny.');return}}catch{}await new Promise(r=>setTimeout(r,2500))}toast('Platba prebehla. Balík sa aktivuje do pár minút – obnov stránku.')},1200);
  if(params.get('renew')&&/^[0-9a-f-]{36}$/i.test(params.get('renew'))){const renewId=params.get('renew');const tryRenew=async()=>{const {data:s}=await client.auth.getSession();if(!s.session){showAuth('Prihlás sa a inzerát sa obnoví automaticky.');return}const {data,error}=await client.rpc('renew_listing',{p_id:renewId});history.replaceState({},'',location.pathname);if(error)say(error.message);else{toast('Inzerát obnovený do '+new Date(data).toLocaleDateString('sk-SK')+'.');refreshMarket()}};client.auth.onAuthStateChange((ev)=>{if(ev==='SIGNED_IN'&&location.search.includes('renew='))setTimeout(tryRenew,500)});setTimeout(tryRenew,1200);}
  if(params.get('payment')==='cancelled')setTimeout(()=>{toast('Platba bola zrušená, nič sa nestrhlo.');history.replaceState(history.state,'',location.pathname)},500);
  renderMarket();
})();
