const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('node:crypto');
const countryData = require('../country-data.js');

describe('index.html sanity checks', () => {
  const indexPath = path.join(__dirname, '..', 'index.html');
  let content;

  beforeAll(() => {
    content = fs.readFileSync(indexPath, 'utf8');
  });

  test('patient country selector lists all 54 African countries and marks detailed profile review as pending', () => {
    const cameroon = countryData.get('CM');
    const nigeria = countryData.get('NG');
    const ghana = countryData.get('GH');
    expect(countryData.all()).toHaveLength(54);
    expect(countryData.all().map(country => country.code)).toEqual(expect.arrayContaining([
      'DZ', 'AO', 'BJ', 'BW', 'BF', 'BI', 'CV', 'CM', 'CF', 'TD', 'KM', 'CG', 'CD', 'CI', 'DJ', 'EG', 'GQ', 'ER',
      'SZ', 'ET', 'GA', 'GM', 'GH', 'GN', 'GW', 'KE', 'LS', 'LR', 'LY', 'MG', 'MW', 'ML', 'MR', 'MU', 'MA', 'MZ',
      'NA', 'NE', 'NG', 'RW', 'ST', 'SN', 'SC', 'SL', 'SO', 'ZA', 'SS', 'SD', 'TZ', 'TG', 'TN', 'UG', 'ZM', 'ZW'
    ]));
    expect(cameroon).toMatchObject({ callingCode: '237', currency: 'XAF', legalReview: 'required', registrationIdentityDocumentRequired: true, emergencyNumber: '1515', emergencyNumberReview: 'confirmed' });
    expect(nigeria).toMatchObject({ callingCode: '234', currency: 'NGN', legalReview: 'required', registrationIdentityDocumentRequired: false, emergencyNumber: null, incomeBands: null });
    expect(ghana).toMatchObject({ callingCode: '233', currency: 'GHS', legalReview: 'required', legalInstrument: null, emergencyNumber: null, incomeBands: null });
    expect(nigeria.healthInsuranceOptions.find(option => option.code === 'public_scheme').label.en).toContain('NHIA');
    expect(nigeria.location.regions).toHaveLength(37);
    expect(nigeria.location.regions.find(region => region.code === 'NG-LA').name.en).toBe('Lagos');
    expect(ghana.location.regions).toBeNull();
    expect(countryData.regionCodes('NG')).toContain('NG-FC');
    expect(countryData.regionCodes('GH')).toBeNull();
  });

  test('patient intake uses country-specific geography and displays local legal-review status', () => {
    const registration = fs.readFileSync(path.join(__dirname, '..', 'patient-registration.js'), 'utf8');
    expect(registration).toContain("countryCode === 'NG'");
    expect(registration).toContain('wz_legal_review');
    expect(registration.indexOf("select('countryCode'")).toBeLessThan(registration.indexOf("select('idType'"));
    expect(content).toContain('<script src="country-data.js"></script>');
    expect(fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8')).toContain('country-data.js');
    expect(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-static.js'), 'utf8')).toContain("'country-data.js'");
  });

  test('persistent Donate button caption asks users to support HFA', () => {
    expect(content).toContain('<strong id="donate-label">Donate</strong><span class="donate-support" id="donate-support">Support HFA</span>');
    expect(content).toContain("'donate-support': LANG==='fr'?'Soutenez HFA':'Support HFA'");
  });

  test('Super Admin dashboard links to the audited portal previews in both languages', () => {
    expect(content).toContain("admin_demo_title:'Demonstrate the portals'");
    expect(content).toContain("admin_demo_title:'Démontrer les portails'");
    expect(content).toContain("onclick=\"navigate('portal-access')\">${t('admin_demo_button')}");
    expect(content).toContain('${isSuperAdmin(CU)?`<div class="card mb18">');
    const portalAccess = fs.readFileSync(path.join(__dirname, '..', 'portal-access.js'), 'utf8');
    expect(portalAccess).toContain("const PORTALS = [['doctor', '🩺'], ['nurse', '💉'], ['patient', '🧑'], ['pharmacist', '💊'], ['labtech', '🧪'], ['admin', '🛡️']]");
    expect(portalAccess).toContain("if (ApiState.enabled) await apiRequest('/api/v1/admin/portal-view', 'POST', { role });");
    expect(portalAccess).toContain('catch (error) { alert(error.message); return; }');
    expect(portalAccess).toContain("const ENTERABLE = ['doctor', 'nurse', 'pharmacist', 'labtech']");
  });

  test('Admin and pharmacist portals open sign-in on static web hosting without claiming accounts are unavailable', () => {
    expect(content).toContain('onclick="goAuth(\'login\',\'pharmacist\');return false;" id="lnd-pharmacist-card"');
    expect(content).toContain('<div class="pc2" onclick="goAuth(\'login\',\'admin\')">');
    expect(content).toContain("noAccounts() && !(tab==='login' && (['admin','pharmacist'].includes(role)||staticDemoAvailable()))");
    expect(content).toContain("['admin','pharmacist'].includes(RROLE)?t('backend_unavailable'):t('accounts_unavailable_body')");
    expect(fs.readFileSync(path.join(__dirname, '..', 'service-worker.js'), 'utf8')).toContain("const CACHE_NAME='hfa-public-v55'");
  });

  test('first visit opens the platform in a saved or browser-supported language', () => {
    expect(content).toContain("const defaultLang = savedLang === 'en' || savedLang === 'fr'");
    expect(content).toContain("(navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en'");
    expect(content).toContain('<div id="lang-pick" class="hid">');
    expect(content).toContain('<div id="land">');
    expect(content).toContain("window.addEventListener('load',()=>{\n  chooseLang(defaultLang);");
    expect(content).not.toContain("show('lang-pick');\nApiState.ready=initializeBackend();");
  });

  test('every script in the page and every site script file is valid JavaScript', () => {
    const inline = [...content.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
    expect(inline.length).toBeGreaterThan(0);
    inline.forEach(code => expect(() => new Function(code)).not.toThrow());
    for (const file of [...content.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]))
      expect(() => new Function(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'))).not.toThrow();
  });

  test('file exists and is not empty', () => {
    expect(content).toBeTruthy();
    expect(content.length).toBeGreaterThan(0);
  });

  test('has a closing </html> element', () => {
    expect(content.toLowerCase()).toContain('</html>');
  });

  test('has a title tag', () => {
    expect(content.toLowerCase()).toMatch(/<title>.*<\/title>/);
  });

  describe('fast static hosting startup',()=>{
    test.each(['healthyfutureafrica.github.io','other-site.github.io'])('does not probe a nonexistent backend on %s',async hostname=>{
      const context={location:{protocol:'https:',hostname},fetch:jest.fn(),ApiState:{loading:false,enabled:false}};
      vm.createContext(context);
      vm.runInContext(content.match(/^async function initializeBackend\([^]*?^}/m)[0],context);
      await context.initializeBackend();
      expect(context.fetch).not.toHaveBeenCalled();
      expect(context.ApiState.loading).toBe(false);
    });
    test('does not include a render-blocking Google Fonts stylesheet in the head',()=>{
      const head=content.slice(0,content.indexOf('</head>'));
      expect(head).not.toContain('fonts.googleapis.com');
      expect(content).toContain("window.addEventListener('load',()=>{");
      expect(content).toContain('window.requestIdleCallback(loadFonts');
    });
  });

  describe('pharmacist portal',()=>{
    test('includes a static pharmacist tile (the only pharmacist entry on the landing page)',()=>{
      expect(content).toContain('id="lnd-pharmacist-card"');
      expect(content).not.toContain('id="lnd-pharmacist"');
      expect(content).toContain('onclick="goAuth(\'login\',\'pharmacist\');return false;" id="lnd-pharmacist-card"');
      expect(content).toContain('id="lnd-pharmacist-title">Pharmacist Portal</h3>');
    });
    function pharmacyContext() {
      const fields={rn:{value:'Synthetic Pharmacist'},re:{value:'pharmacist@example.invalid'},rpa:{value:'Synthetic-password-123'},rph:{value:'+237600000000'},rtc:{checked:true},le:{value:''},'ph-credential-review':{checked:false},'ph-review-status':{textContent:''}};
      ['pharmacyName','pharmacyAddress','pharmacyLocation','pharmacyLicense','businessRegistration','minsanteAuthorization','ownerName','ownerIdNumber'].forEach(name=>{fields['ph-'+name]={value:'Synthetic '+name};});
      fields['ph-ownerIdType']={value:'passport'};
      PH_DOC_KINDS.forEach(kind=>{fields['phd-'+kind]={value:'selected',files:[{name:kind+'.pdf',type:'application/pdf',size:1024}]};});
      const context={T:{en:{},fr:{}},LANG:'en',DB:{users:[]},ApiState:{enabled:false},CU:{id:'admin-test',role:'admin'},CP:'mgr-approvals',
        $:id=>fields[id],t:key=>key,amsg:jest.fn(),swtTab:jest.fn(),todayD:()=>'2026-10-10',nextHfaId:()=>'HFA-PH-TEST',tsNow:()=>'test time',log:jest.fn(),closeMo:jest.fn(),navigate:jest.fn(),backendAdminUpdate:jest.fn(),apiRequest:jest.fn().mockResolvedValue({}),priceCurrency:()=>'XAF',G:id=>context.DB.users.find(user=>user.id===id)};
      vm.createContext(context);
      const source=fs.readFileSync(path.join(__dirname,'..','pharmacist.js'),'utf8').split('NAV.admin[2].items.push')[0];
      vm.runInContext(source,context);
      return {context,fields};
    }
    const PH_DOC_KINDS=['pharmacistLicense','businessLicense','minsanteAuthorization','ownerIdentity'];
    test('requires the pharmacist licence before registration',async()=>{
      const {context,fields}=pharmacyContext();fields['ph-pharmacyLicense'].value='';
      await context.registerPharmacist();
      expect(context.DB.users).toHaveLength(0);expect(context.amsg).toHaveBeenCalledWith('license_required');
    });
    test('never creates a pharmacy account in the browser without the HFA server',async()=>{
      const {context}=pharmacyContext();await context.registerPharmacist();
      expect(context.DB.users).toHaveLength(0);
      expect(context.amsg).toHaveBeenCalledWith('accounts_unavailable_body','i');
      expect(context.apiRequest).not.toHaveBeenCalled();
    });
    const pendingPharmacy=context=>{
      const user={id:'pha-test',role:'pharmacist',status:'pending_approval',pharmacyDocuments:Object.fromEntries(PH_DOC_KINDS.map(kind=>[kind,{fileName:kind+'.pdf',mime:'application/pdf'}]))};
      ['pharmacyName','pharmacyAddress','pharmacyLocation','pharmacyLicense','businessRegistration','minsanteAuthorization','ownerName','ownerIdNumber'].forEach(name=>{user[name]='Synthetic '+name;});
      user.ownerIdType='passport';context.DB.users.push(user);return user;
    };
    test('sends only account details and pharmacist licence at registration',async()=>{
      const {context}=pharmacyContext();context.ApiState.enabled=true;
      context.HFAOffline={submitRegistration:jest.fn().mockResolvedValue({queued:true})};await context.registerPharmacist();
      const [path,body]=context.HFAOffline.submitRegistration.mock.calls[0];
      expect(path).toBe('/api/auth/register/pharmacist');
      expect(body).toEqual({name:'Synthetic Pharmacist',email:'pharmacist@example.invalid',password:'Synthetic-password-123',phone:'+237600000000',pharmacyLicense:'Synthetic pharmacyLicense'});
      expect(context.amsg).toHaveBeenCalledWith('offline_registration_queued','i');
    });
    test('blocks approval when a registration document is missing',async()=>{
      const {context,fields}=pharmacyContext();const user=pendingPharmacy(context);
      delete user.pharmacyDocuments.minsanteAuthorization;fields['ph-credential-review'].checked=true;
      context.approvePharmacist(user.id);
      expect(user.status).toBe('pending_approval');expect(fields['ph-review-status'].textContent).toBe('pharmacy_docs_missing');
    });
    test('requires explicit admin review and blocks patient approval',async()=>{
      const {context,fields}=pharmacyContext();const user=pendingPharmacy(context);
      context.approvePharmacist(user.id);expect(user.status).toBe('pending_approval');
      fields['ph-credential-review'].checked=true;context.CU={id:'patient-test',role:'patient'};
      context.approvePharmacist(user.id);expect(user.status).toBe('pending_approval');
      context.CU={id:'admin-test',role:'admin'};context.approvePharmacist(user.id);
      expect(user).toMatchObject({status:'active',pharmacyValidatedBy:'admin-test'});
    });
    test('queues pharmacist changes offline and applies them to the saved inventory',async()=>{
      const {context}=pharmacyContext();
      context.CU={id:'pha-1',role:'pharmacist',pharmacyName:'Synthetic Pharmacy'};Object.assign(context.ApiState,{enabled:true,offline:true});
      context.HFAOffline={enqueue:jest.fn().mockResolvedValue(),save:jest.fn().mockResolvedValue()};context.crypto=require('node:crypto').webcrypto;context.structuredClone=structuredClone;
      vm.runInContext("PH_DATA={items:[{id:'item-1',name:'Amlodipine',price:4.5,stock:5,pharmacistId:'pha-1'}],orders:[{id:'order-1',itemId:'item-1',quantity:2,status:'requested',method:'pickup'}]}",context);
      await context.phRequest('/api/pharmacy/items/item-1','PATCH',{stock:9});
      await context.phRequest('/api/pharmacy/orders/order-1','PATCH',{status:'cancelled'});
      const added=await context.phRequest('/api/pharmacy/items','POST',{name:'Paracetamol',price:1,stock:3});
      expect(added).toEqual({status:'queued'});
      const data=await context.phRequest('/api/pharmacy');
      expect(data.items.map(item=>[item.name,item.stock])).toEqual([['Amlodipine',11],['Paracetamol',3]]);
      expect(data.orders[0].status).toBe('cancelled');
      expect(context.HFAOffline.enqueue.mock.calls[2][0].body.id).toBe(data.items[1].id);
      expect(context.HFAOffline.enqueue.mock.calls.map(([request])=>request.method)).toEqual(['PATCH','PATCH','POST']);
      expect(context.apiRequest).not.toHaveBeenCalled();
    });
    test('queues a short pharmacist registration when the server is unreachable',async()=>{
      const {context}=pharmacyContext();context.ApiState.enabled=true;
      context.HFAOffline={submitRegistration:jest.fn().mockResolvedValue({queued:true})};
      await context.registerPharmacist();
      expect(context.HFAOffline.submitRegistration).toHaveBeenCalledWith('/api/auth/register/pharmacist',expect.objectContaining({pharmacyLicense:'Synthetic pharmacyLicense'}));
      expect(context.amsg).toHaveBeenCalledWith('offline_registration_queued','i');
    });
    test('converts XAF inventory entry to canonical USD exactly once',async()=>{
      const {context,fields}=pharmacyContext();context.CU={id:'pharmacy-test',role:'pharmacist'};context.ApiState.enabled=true;
      context.phForm=jest.fn();context.showPharmacyItem();
      expect(context.phForm.mock.calls[0][1]).toContain('pharmacy_price (XAF)');
      Object.assign(fields,{'pi-name':{value:'Test medicine'},'pi-strength':{value:'10 mg'},'pi-unit':{value:'Box'},'pi-batch':{value:'Test batch'},'pi-expiry':{value:'2099-12-31'},'pi-stock':{value:'5'},'pi-price':{value:'1200'},'pi-rx':{checked:true}});
      await context.phForm.mock.calls[0][2]();
      expect(context.apiRequest).toHaveBeenCalledWith('/api/pharmacy/items','POST',expect.objectContaining({price:2,requiresPrescription:true}));
    });
    test('provides patient QR, camera POS and shared recorded-sale history without exposing offline checkout',async()=>{
      const {context}=pharmacyContext();
      const source=fs.readFileSync(path.join(__dirname,'..','pharmacist.js'),'utf8');
      expect(source).toContain("phRequest('/api/pharmacy/patient-code','POST'");
      expect(source).toContain("phRequest('/api/pharmacy/pos','POST'");
      expect(source).toContain("new BarcodeDetector({formats:['qr_code']})");
      expect(source).toContain('renderPharmacySales(PH_DATA.sales,pharmacist)');
      context.ApiState.enabled=true;context.ApiState.offline=true;
      await expect(context.phRequest('/api/pharmacy/pos','POST',{})).rejects.toThrow('pharmacy_pos_online');
      expect(context.apiRequest).not.toHaveBeenCalled();
      expect(context.HFAOffline?.enqueue).toBeUndefined();
    });
  });

  describe('CEMAC price conversion',()=>{
    function prices(country,lang='en') {
      const context={LANG:lang,CU:null,Intl,HFACountryData:countryData,localStorage:{getItem:()=>country}};
      vm.createContext(context);
      ['priceCountry','priceCurrency','money','localPriceText'].forEach(name=>vm.runInContext(content.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0],context));
      return context;
    }
    test('lists all African countries and marks local currencies without implying unconfigured conversions',()=>{
      const offline=fs.readFileSync(path.join(__dirname,'..','offline.js'),'utf8');
      const helper=offline.match(/^function priceCountryOptions\([^]*?^}/m)[0];
      const context={Intl};
      vm.createContext(context);
      vm.runInContext(helper,context);
      const options=context.priceCountryOptions(countryData.all(),'en');
      expect(options).toHaveLength(55);
      expect(options.find(([code])=>code==='GH')[1]).toBe('Ghana (GHS; USD prices)');
      expect(options.find(([code])=>code==='CM')[1]).toBe('Cameroon (XAF; USD 1 = XAF 600)');
      expect(options[0]).toEqual(['OTHER','Outside Africa (USD prices)']);
    });
    test.each(['CM','CF','TD','CG','GQ','GA'])('converts USD at 600 XAF for %s',country=>{
      const context=prices(country);
      expect(context.money(5)).toBe('XAF 3,000');
      expect(context.money(2)).toBe('XAF 1,200');
      expect(context.money(10)).toBe('XAF 6,000');
      expect(context.money(3000,'XAF')).toBe('XAF 3,000');
      expect(context.localPriceText('USD 5 to USD 20; $2; 10 $')).toBe('XAF 3,000 to XAF 12,000; XAF 1,200; XAF 6,000');
    });
    test('keeps USD outside CEMAC and rounds fractional XAF',()=>{
      expect(prices('OTHER').money(5)).toBe('USD 5.00');
      expect(prices('GH').money(5)).toBe('USD 5.00');
      expect(prices('CM').money(0.01)).toBe('XAF 6');
      expect(prices('GA','fr').money(5)).toMatch(/^XAF 3\s000$/);
    });
  });

  describe('public offline caching', () => {
    function workerContext() {
      const handlers={}, saved=new Map();
      const cache={match:jest.fn(async url=>saved.get(url)?.clone()),put:jest.fn(async(url,response)=>saved.set(url,response.clone()))};
      const context={URL,Response,AbortSignal,setTimeout,
        self:{location:{href:'https://example.invalid/hfa/service-worker.js'},addEventListener:(type,handler)=>{handlers[type]=handler;},skipWaiting:jest.fn(),clients:{claim:jest.fn()}},
        caches:{open:jest.fn(async()=>cache),keys:jest.fn(async()=>['hfa-public-old','other-app']),delete:jest.fn()},
        fetch:jest.fn(async()=>new Response('Public version one',{status:200})),
      };
      vm.createContext(context);
      vm.runInContext(fs.readFileSync(path.join(__dirname,'..','service-worker.js'),'utf8'),context);
      return {context,handlers,cache,saved};
    }

    test('precaches only public assets and claims the installed worker',async()=>{
      const {context,handlers,saved}=workerContext();
      let pending;
      handlers.install({waitUntil:promise=>{pending=promise;}});
      await pending;
      expect([...saved.keys()]).toEqual(['https://example.invalid/hfa/','https://example.invalid/hfa/offline.js','https://example.invalid/hfa/offline-uploads.js','https://example.invalid/hfa/offline-session.js','https://example.invalid/hfa/pharmacist.js','https://example.invalid/hfa/hfa-numbering.js','https://example.invalid/hfa/i18n.js','https://example.invalid/hfa/hfa-ui.js','https://example.invalid/hfa/country-data.js','https://example.invalid/hfa/patient-registration.js','https://example.invalid/hfa/portal-access.js','https://example.invalid/hfa/security.js','https://example.invalid/hfa/hfa-fhir.js','https://example.invalid/hfa/privacy-centre.js','https://example.invalid/hfa/session-guard.js','https://example.invalid/hfa/clinical-sync.js','https://example.invalid/hfa/mobile-money.js','https://example.invalid/hfa/calls.js','https://example.invalid/hfa/real-world.js','https://example.invalid/hfa/governance-ui.js','https://example.invalid/hfa/hfa-triage.js','https://example.invalid/hfa/triage-assistant.js','https://example.invalid/hfa/ambulance.js','https://example.invalid/hfa/dispatch-ui.js','https://example.invalid/hfa/hfa-medsafety.js','https://example.invalid/hfa/care-tools-ui.js','https://example.invalid/hfa/specimens-ui.js','https://example.invalid/hfa/hfa-surveillance.js','https://example.invalid/hfa/hfa-ai-eval.js','https://example.invalid/hfa/ai-assist.js','https://example.invalid/hfa/ai-centre.js','https://example.invalid/hfa/nurse-workforce.js','https://example.invalid/hfa/earnings.js','https://example.invalid/hfa/care-plus.js','https://example.invalid/hfa/coverage-ui.js','https://example.invalid/hfa/validation.js','https://example.invalid/hfa/assets/hfa-logo.svg']);
      expect(context.self.skipWaiting).toHaveBeenCalled();
      handlers.activate({waitUntil:promise=>{pending=promise;}});
      await pending;
      expect(context.caches.delete).toHaveBeenCalledWith('hfa-public-old');
      expect(context.caches.delete).not.toHaveBeenCalledWith('other-app');
    });

    test.each([
      ['GET','https://example.invalid/api/session'],
      ['POST','https://example.invalid/hfa/index.html'],
      ['GET','https://external.invalid/index.html'],
      ['GET','https://example.invalid/hfa/index.html?token=private'],
    ])('never intercepts %s %s', (method,url)=>{
      const {handlers}=workerContext();
      const respondWith=jest.fn();
      handlers.fetch({request:{method,url},respondWith});
      expect(respondWith).not.toHaveBeenCalled();
    });

    test('reopens the scoped app from cache without connectivity',async()=>{
      const {context,handlers,saved}=workerContext();
      saved.set('https://example.invalid/hfa/',new Response('Saved public page'));
      context.fetch.mockRejectedValue(new Error('Offline'));
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/'},respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Saved public page');
    });

    test('shows the saved page after a short wait when the network stalls',async()=>{
      const {context,handlers,saved}=workerContext();
      vm.runInContext('NETWORK_GRACE=20',context);
      saved.set('https://example.invalid/hfa/',new Response('Cached page'));
      context.fetch.mockImplementation(()=>new Promise(()=>{}));
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/'},respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Cached page');
    });

    test('serves the current page when online even if an older or broken copy is saved',async()=>{
      const {context,handlers,saved}=workerContext();
      saved.set('https://example.invalid/hfa/',new Response('Old broken page'));
      context.fetch.mockResolvedValue(new Response('Current page'));
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/',mode:'navigate'},respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Current page');
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(await saved.get('https://example.invalid/hfa/').text()).toBe('Current page');
    });

    test('falls back to the saved page when the server answers with an error',async()=>{
      const {context,handlers,saved}=workerContext();
      saved.set('https://example.invalid/hfa/',new Response('Saved page'));
      context.fetch.mockResolvedValue(new Response('Bad gateway',{status:502}));
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/'},respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Saved page');
    });

    test('loads the page from the network when browser storage is broken',async()=>{
      const {context,handlers}=workerContext();
      context.caches.open.mockRejectedValue(new Error('Unexpected internal error'));
      context.fetch.mockResolvedValue(new Response('Network page'));
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/',mode:'navigate'},respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Network page');
    });

    test('fetches an uncached navigation by URL instead of re-sending the navigation request',async()=>{
      const {context,handlers,saved}=workerContext();
      context.fetch.mockResolvedValue(new Response('Fresh page'));
      const request={method:'GET',url:'https://example.invalid/hfa/',mode:'navigate'};
      let pending;
      handlers.fetch({request,respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Fresh page');
      expect(context.fetch).toHaveBeenCalledWith('https://example.invalid/hfa/',expect.objectContaining({signal:expect.any(AbortSignal)}));
      expect(context.fetch.mock.calls[0][0]).not.toBe(request);
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(saved.has('https://example.invalid/hfa/')).toBe(true);
    });

    test('serves a redirected page without the redirect flag and maps index.html to the app root',async()=>{
      const {context,handlers,saved}=workerContext();
      const redirected=new Response('Redirected page');Object.defineProperty(redirected,'redirected',{value:true});
      context.fetch.mockResolvedValue(redirected);
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/index.html',mode:'navigate'},respondWith:promise=>{pending=promise;}});
      const response=await pending;
      expect(response.redirected).toBe(false);
      expect(await response.text()).toBe('Redirected page');
      expect(context.fetch).toHaveBeenCalledWith('https://example.invalid/hfa/',expect.anything());
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(saved.has('https://example.invalid/hfa/')).toBe(true);
    });

    test('loads the page normally if anything in the worker fails',async()=>{
      const {context,handlers}=workerContext();
      const request={method:'GET',url:'https://example.invalid/hfa/',mode:'navigate'};
      context.caches.open.mockRejectedValue(new Error('Unexpected internal error'));
      context.fetch.mockImplementation(async input=>{ if (input===request) return new Response('Plain page'); throw new TypeError('Failed to fetch'); });
      let pending;
      handlers.fetch({request,respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Plain page');
    });

    test('works in older browsers without AbortSignal.timeout',async()=>{
      const handlers={};
      const context={URL,Response,AbortController,setTimeout,AbortSignal:{},
        self:{location:{href:'https://example.invalid/hfa/service-worker.js'},addEventListener:(type,handler)=>{handlers[type]=handler;},skipWaiting:jest.fn(),clients:{claim:jest.fn()}},
        caches:{open:jest.fn(async()=>({match:async()=>undefined,put:async()=>{}})),keys:jest.fn(async()=>[]),delete:jest.fn()},
        fetch:jest.fn(async(url,options)=>{ expect(options.signal).toBeDefined(); return new Response('Page'); })};
      vm.createContext(context);
      vm.runInContext(fs.readFileSync(path.join(__dirname,'..','service-worker.js'),'utf8'),context);
      let pending;
      handlers.fetch({request:{method:'GET',url:'https://example.invalid/hfa/',mode:'navigate'},respondWith:promise=>{pending=promise;}});
      expect(await (await pending).text()).toBe('Page');
    });

    test('still installs when caching fails, so a fixed worker can replace a broken one',async()=>{
      const {context,handlers}=workerContext();
      context.caches.open.mockRejectedValue(new Error('Unexpected internal error'));
      let pending;
      handlers.install({waitUntil:promise=>{pending=promise;}});
      await expect(pending).resolves.toBeUndefined();
      expect(context.self.skipWaiting).toHaveBeenCalled();
    });

    test('bounds public-content refresh requests with an abort signal',async()=>{
      const {context}=workerContext();
      await context.refreshPublicShell();
      expect(context.fetch).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({signal:expect.any(AbortSignal)}));
    });

    test('refreshes public content on reconnection and announces the update',async()=>{
      const {context,handlers,saved}=workerContext();
      saved.set('https://example.invalid/hfa/',new Response('Old public page'));
      context.fetch.mockResolvedValue(new Response('New public page'));
      const source={postMessage:jest.fn()};
      let pending;
      handlers.message({data:{type:'REFRESH_PUBLIC'},source,waitUntil:promise=>{pending=promise;}});
      await pending;
      expect(await saved.get('https://example.invalid/hfa/').text()).toBe('New public page');
      expect(source.postMessage).toHaveBeenCalledWith({type:'PUBLIC_REFRESHED',changed:true});
    });

    test('retains the saved version when a refresh fails',async()=>{
      const {context,handlers,saved}=workerContext();
      saved.set('https://example.invalid/hfa/',new Response('Old public page'));
      context.fetch.mockRejectedValue(new Error('Unavailable'));
      const source={postMessage:jest.fn()};
      let pending;
      handlers.message({data:{type:'REFRESH_PUBLIC'},source,waitUntil:promise=>{pending=promise;}});
      await pending;
      expect(await saved.get('https://example.invalid/hfa/').text()).toBe('Old public page');
      expect(source.postMessage).toHaveBeenCalledWith({type:'PUBLIC_REFRESH_FAILED'});
    });
  });

  describe('free health assistant disclaimers', () => {
    describe('durable encrypted upload vault',()=>{
      function uploadVaultContext() {
        const {webcrypto}=require('node:crypto');
        const {File}=require('node:buffer');
        const {TextEncoder,TextDecoder}=require('node:util');
        const tables={accounts:new Map(),files:new Map()};
        const storage={
          read:jest.fn(async(store,key)=>key===undefined?[...tables[store].values()].map(record=>structuredClone(record)):structuredClone(tables[store].get(key))),
          write:jest.fn(async(store,records,remove)=>records.forEach(record=>remove?tables[store].delete(record.id):tables[store].set(store==='accounts'?record.ownerId:record.id,structuredClone(record)))),
        };
        const clock={now:1000},received=new Set();
        const fetcher=jest.fn(async(url,options)=>{
          if (url==='/api/session') return new Response(JSON.stringify({user:{id:'owner-one'}}));
          const id=url.split('/').pop();received.add(id);
          return new Response(JSON.stringify({id,ownerId:'owner-one',status:'stored'}));
        });
        const context={crypto:webcrypto,TextEncoder,TextDecoder,AbortSignal,fetch:fetcher,Uint8Array,Date};
        vm.createContext(context);
        const source=fs.readFileSync(path.join(__dirname,'..','offline-uploads.js'),'utf8');
        vm.runInContext(source.split('globalThis.OfflineFileVault=OfflineFileVault;')[0]+'globalThis.OfflineFileVault=OfflineFileVault;',context);
        const makeVault=()=>new context.OfflineFileVault({storage,cryptography:webcrypto,fetcher,now:()=>clock.now});
        const file=new File(['%PDF-1.4\nPrivate synthetic content'],'synthetic-private.pdf',{type:'application/pdf'});
        const deviceKey=()=>webcrypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
        return {makeVault,clock,fetcher,received,tables,file,deviceKey};
      }

      test('reopens encrypted files after seven offline days and syncs with the same account',async()=>{
        const {makeVault,clock,tables,file,deviceKey}=uploadVaultContext();
        const key=await deviceKey(),first=makeVault();
        first.attach('owner-one',key);
        await first.stage([file]);
        const record=[...tables.files.values()][0];
        expect(new TextDecoder().decode(record.file.encrypted)).not.toContain('Private synthetic');
        expect(new TextDecoder().decode(record.metadata.encrypted)).not.toContain(file.name);
        first.lock();clock.now+=7*86400000;
        const reopened=makeVault();
        reopened.attach('owner-one',await deviceKey());
        await expect(reopened.details((await reopened.entries())[0])).rejects.toThrow();
        reopened.attach('owner-one',key);
        expect(await reopened.details((await reopened.entries())[0])).toMatchObject({fileName:file.name});
        expect(await reopened.sync()).toBe('synced');
        expect(tables.files.size).toBe(0);
      });

      test('keeps the queue through session expiry and blocks a different account',async()=>{
        const {makeVault,fetcher,tables,file,deviceKey}=uploadVaultContext();
        const vault=makeVault();vault.attach('owner-one',await deviceKey());await vault.stage([file]);
        fetcher.mockResolvedValueOnce(new Response('',{status:401}));
        expect(await vault.sync()).toBe('signin');
        expect(tables.files.size).toBe(1);
        fetcher.mockResolvedValueOnce(new Response(JSON.stringify({user:{id:'owner-two'}})));
        expect(await vault.sync()).toBe('wrong-account');
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(tables.files.size).toBe(1);
        expect(await vault.sync()).toBe('synced');
      });

      test('retries a lost acknowledgement with the same upload ID, even days later',async()=>{
        const {makeVault,fetcher,clock,tables,file,received,deviceKey}=uploadVaultContext();
        const vault=makeVault();vault.attach('owner-one',await deviceKey());await vault.stage([file]);
        const id=[...tables.files.keys()][0];
        fetcher.mockImplementationOnce(async()=>new Response(JSON.stringify({user:{id:'owner-one'}})))
          .mockImplementationOnce(async url=>{received.add(url.split('/').pop());throw new Error('Acknowledgement lost');});
        expect(await vault.sync()).toBe('pending');
        expect(tables.files.size).toBe(1);
        clock.now+=4*86400000;
        expect(await vault.sync()).toBe('synced');
        expect([...received]).toEqual([id]);
      });

      test('rejects unsupported files and never removes an invalid receipt',async()=>{
        const {makeVault,file,fetcher,tables,deviceKey}=uploadVaultContext();
        const {File}=require('node:buffer');
        const vault=makeVault();vault.attach('owner-one',await deviceKey());
        await expect(vault.stage([new File(['<html>invalid</html>'],'invalid.pdf')])).rejects.toThrow('Only PDF');
        await vault.stage([file]);
        fetcher.mockImplementationOnce(async()=>new Response(JSON.stringify({user:{id:'owner-one'}})))
          .mockResolvedValueOnce(new Response(JSON.stringify({id:'wrong-receipt',ownerId:'owner-one',status:'stored'})));
        expect(await vault.sync()).toBe('pending');
        expect(tables.files.size).toBe(1);
      });

      test('refuses to queue files when no account is signed in',async()=>{
        const {makeVault,file}=uploadVaultContext();
        await expect(makeVault().stage([file])).rejects.toThrow('Sign in to save files on this device');
      });
    });

    describe('seven-day offline accounts',()=>{
      function offlineContext() {
        const {webcrypto}=require('node:crypto');
        const {TextEncoder,TextDecoder}=require('node:util');
        const tables={profiles:new Map(),outbox:new Map(),registrations:new Map()},keys={profiles:'userId',outbox:'id',registrations:'id'};
        const storage={
          read:async(store,key)=>key===undefined?[...tables[store].values()].map(record=>({...record})):tables[store].has(key)?{...tables[store].get(key)}:undefined,
          write:async(store,records,remove)=>records.forEach(record=>remove?tables[store].delete(record[keys[store]]):tables[store].set(record[keys[store]],{...record})),
        };
        const clock={now:Date.UTC(2026,9,1)};
        const context={crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,JSON,atob};
        vm.createContext(context);
        const source=fs.readFileSync(path.join(__dirname,'..','offline-session.js'),'utf8');
        vm.runInContext(source.split('globalThis.OfflineSession=OfflineSession;')[0]+'globalThis.OfflineSession=OfflineSession;',context);
        // The HFA server's per-account secret (backend/offline-keys.js); null = offline or revoked.
        const server={secret:webcrypto.getRandomValues(new Uint8Array(32))};
        const make=()=>new context.OfflineSession({storage,cryptography:webcrypto,now:()=>clock.now,serverKey:async()=>server.secret});
        return {make,clock,tables,server,storage};
      }
      const user={id:'pha-1',email:'Pharmacy@Example.invalid'};

      test('signs in offline for up to seven days after the last connection',async()=>{
        const {make,clock}=offlineContext();
        await make().remember(user,'Synthetic-password-123');
        clock.now+=7*86400000-60000;
        await expect(make().signIn('pharmacy@example.invalid','Wrong-password-123')).rejects.toThrow('invalid_creds');
        await expect(make().signIn('other@example.invalid','Synthetic-password-123')).rejects.toThrow('offline_no_account');
        const device=make();
        expect((await device.signIn(' PHARMACY@example.invalid ','Synthetic-password-123')).userId).toBe('pha-1');
        expect(device.expired()).toBe(false);
        clock.now+=120000;
        expect(device.expired()).toBe(true);
        await expect(make().signIn('pharmacy@example.invalid','Synthetic-password-123')).rejects.toThrow('offline_expired');
      },15000);

      test('a restored online session renews the seven-day window',async()=>{
        const {make,clock}=offlineContext();
        await make().remember(user,'Synthetic-password-123');
        clock.now+=6*86400000;
        await make().resume('pha-1');
        clock.now+=6*86400000;
        expect((await make().signIn(user.email,'Synthetic-password-123')).userId).toBe('pha-1');
        expect(await make().resume('unknown-user')).toBeNull();
      },15000);

      test('keeps offline work in an encrypted snapshot that survives a password change',async()=>{
        const {make,tables}=offlineContext();
        const {TextDecoder}=require('node:util');
        const device=make();await device.remember(user,'Synthetic-password-123');
        await device.saveSnapshot({user,db:{medicalDocuments:[{fileName:'private-scan.pdf'}]}});
        expect(new TextDecoder().decode(tables.profiles.get('pha-1').snapshot.encrypted)).not.toContain('private-scan');
        await make().remember(user,'Changed-password-456');
        const reopened=make();await reopened.signIn(user.email,'Changed-password-456');
        expect((await reopened.loadSnapshot()).db.medicalDocuments[0].fileName).toBe('private-scan.pdf');
      },15000);

      test('never stores the data key: the copy opens only with the password or the server secret',async()=>{
        const {make,tables,server}=offlineContext();
        const device=make();await device.remember(user,'Synthetic-password-123');
        await device.saveSnapshot({user,db:{medicalDocuments:[{fileName:'private-scan.pdf'}]}});
        const stored=tables.profiles.get('pha-1');
        expect(stored.key).toBeUndefined();expect(stored.verifier).toBeUndefined();
        expect(stored.passwordWrap).toBeDefined();expect(stored.serverWrap).toBeDefined();
        server.secret=null;                                           // offline: only the password can open it
        await expect(make().signIn(user.email,'Wrong-password-123')).rejects.toThrow('invalid_creds');
        const reopened=make();await reopened.signIn(user.email,'Synthetic-password-123');
        expect((await reopened.loadSnapshot()).db.medicalDocuments[0].fileName).toBe('private-scan.pdf');
      },30000);

      test('erases the copy and its queue after five wrong offline passwords',async()=>{
        const {make,tables}=offlineContext();
        const device=make();await device.remember(user,'Synthetic-password-123');
        await device.enqueue({path:'/api/x',method:'POST',body:{}});
        for (let attempt=1;attempt<5;attempt++) await expect(make().signIn(user.email,'Wrong-password-'+attempt)).rejects.toThrow('invalid_creds');
        expect(tables.profiles.get('pha-1').failures).toBe(4);
        await expect(make().signIn(user.email,'Wrong-password-5')).rejects.toThrow('offline_wiped');
        expect(tables.profiles.size).toBe(0);expect(tables.outbox.size).toBe(0);
        await expect(make().signIn(user.email,'Synthetic-password-123')).rejects.toThrow('offline_no_account');
      },60000);

      test('a correct password resets the failure count',async()=>{
        const {make,tables}=offlineContext();
        await make().remember(user,'Synthetic-password-123');
        await expect(make().signIn(user.email,'Wrong-password-1')).rejects.toThrow('invalid_creds');
        await make().signIn(user.email,'Synthetic-password-123');
        expect(tables.profiles.get('pha-1').failures).toBe(0);
      },30000);

      test('revoking offline access erases the device copy when it reconnects',async()=>{
        const {make,tables,server}=offlineContext();
        const {webcrypto}=require('node:crypto');
        const device=make();await device.remember(user,'Synthetic-password-123');
        await device.saveSnapshot({user,db:{notes:['secret']}});
        server.secret=webcrypto.getRandomValues(new Uint8Array(32)); // administrator revoked: the server rotated the secret
        expect(await make().resume('pha-1')).toBeNull();
        expect(tables.profiles.size).toBe(0);
        const fresh=make();await fresh.remember(user,'Synthetic-password-123');
        expect(await fresh.loadSnapshot()).toBeNull();                 // a new, empty copy; the old one is gone
      },30000);

      test('deletes the readable copy after seven days without a connection',async()=>{
        const {make,clock,tables}=offlineContext();
        const device=make();await device.remember(user,'Synthetic-password-123');
        await device.saveSnapshot({user,db:{}});
        clock.now+=7*86400000+1000;
        expect(await make().purgeExpired()).toBe(1);
        expect(tables.profiles.get('pha-1').snapshot).toBeNull();
      },30000);

      test('upgrades copies made by the earlier version, which kept the key on the device',async()=>{
        const {make,tables,clock}=offlineContext();
        const {webcrypto}=require('node:crypto');
        const legacy=make(),salt=webcrypto.getRandomValues(new Uint8Array(16)),key=await legacy.newKey();
        const snapshot=await legacy.seal(key,{user,db:{notes:['kept']}},'pha-1:snapshot');
        tables.profiles.set('pha-1',{userId:'pha-1',email:'pharmacy@example.invalid',phone:'',salt,verifier:await legacy.verifier('Synthetic-password-123',salt),key,snapshot,lastOnlineAt:clock.now});
        const device=make();await device.signIn(user.email,'Synthetic-password-123');
        expect((await device.loadSnapshot()).db.notes).toEqual(['kept']);
        const stored=tables.profiles.get('pha-1');
        expect(stored.v).toBe(2);expect(stored.key).toBeUndefined();expect(stored.verifier).toBeUndefined();
      },30000);

      test('replays queued changes in order, stops on network loss and drops refused ones',async()=>{
        const {make,tables}=offlineContext();
        const device=make();await device.remember(user,'Synthetic-password-123');
        for (const stock of [1,2,3]) await device.enqueue({path:'/api/pharmacy/items/a',method:'PATCH',body:{stock}});
        const sent=[];
        let result=await device.flush(async request=>{if(request.body.stock===2)throw new TypeError('Failed to fetch');sent.push(request.body.stock);});
        expect(result).toMatchObject({sent:1,stopped:true});expect(tables.outbox.size).toBe(2);
        result=await device.flush(async request=>{if(request.body.stock===2)throw Object.assign(new Error('Invalid fulfillment transition'),{status:409});sent.push(request.body.stock);});
        expect(result).toMatchObject({sent:1,failures:['Invalid fulfillment transition']});
        expect(sent).toEqual([1,3]);expect(tables.outbox.size).toBe(0);
      });

      test('submits registrations saved offline once and removes them from the device',async()=>{
        const {make,tables}=offlineContext();
        const {TextDecoder}=require('node:util');
        const device=make();
        await device.queueRegistration('/api/auth/register/pharmacist',{email:'New@Example.invalid',password:'Synthetic-password-123',documents:{ownerIdentity:{content:'JVBERi0='}}});
        expect(new TextDecoder().decode([...tables.registrations.values()][0].payload.encrypted)).not.toContain('Synthetic-password');
        expect(await device.submitRegistrations(async()=>{throw new TypeError('Failed to fetch');})).toEqual([]);
        expect(tables.registrations.size).toBe(1);
        const send=jest.fn().mockResolvedValue({user:{status:'pending_approval'}});
        const results=await device.submitRegistrations(send);
        expect(send).toHaveBeenCalledWith('/api/auth/register/pharmacist',expect.objectContaining({email:'New@Example.invalid'}));
        expect(results).toEqual([expect.objectContaining({email:'new@example.invalid',ok:true})]);
        expect(tables.registrations.size).toBe(0);
      });
    });

    test('names the assistant SLY in English and French', ()=>{
      expect((content.match(/fh_assistant_title:'SLY'/g)||[])).toHaveLength(2);
    });

    function assistantContext() {
      const context={
        LANG:'en',IC:{warn:'WARNING ICON'},
        t:key=>({fh_assistant_disclaimer_title:'Disclaimer first',fh_assistant_disclaimer_body:'General education, not diagnosis.',fh_assistant_answer_intro:'Reviewed guidance:',fh_assistant_redflags:'Seek care if:',fh_assistant_emergency:'Call emergency services now.',fh_assistant_no_match:'No reviewed match.'}[key]||key),
        FREE_HEALTH_TOPICS:[{keywords:{en:['sore throat']},guidance:{en:['Rest and stay hydrated.']},redFlags:{en:['Seek care if breathing is difficult.']}}],
        NUTRITION_ESSENTIALS:[{text:{en:'Choose balanced meals.'}},{text:{en:'Drink water.'}},{text:{en:'Limit added salt.'}}],
        EXERCISE_ESSENTIALS:[{text:{en:'Start with short, easy walks.'}},{text:{en:'Increase activity gradually.'}},{text:{en:'Stop if you feel unwell.'}}],
        fhL:field=>field?.[context.LANG]??field,
      };
      vm.createContext(context);
      const source=content.match(/^function fhAssistantResponse\([^]*?^}/m);
      expect(source).not.toBeNull();
      vm.runInContext(source[0],context);
      return context;
    }

    test.each([
      ['What should I eat?', 'Choose balanced meals.'],
      ['How do I start exercise?', 'Start with short, easy walks.'],
      ['What can help a sore throat?', 'Rest and stay hydrated.'],
    ])('puts the disclaimer before advice for %s', (question,advice)=>{
      const response=assistantContext().fhAssistantResponse(question);
      expect(response.indexOf('Disclaimer first')).toBeGreaterThanOrEqual(0);
      expect(response.indexOf('Disclaimer first')).toBeLessThan(response.indexOf(advice));
    });

    test.each([
      ['I have chest pain', 'Call emergency services now.'],
      ['Tell me about a topic not covered here', 'No reviewed match.'],
    ])('puts the disclaimer before non-guidance response for %s', (question,message)=>{
      const response=assistantContext().fhAssistantResponse(question);
      expect(response.indexOf('Disclaimer first')).toBeGreaterThanOrEqual(0);
      expect(response.indexOf('Disclaimer first')).toBeLessThan(response.indexOf(message));
    });
  });

  describe('profile document uploads', () => {
    function uploadContext(role='patient', documentType='passport') {
      const fields = {};
      Object.assign(fields,{rn:{value:'Synthetic User'},re:{value:'synthetic@example.invalid'},rpa:{value:'Synthetic-password-123'},rph:{value:'+237600000000'},rtc:{checked:true},rli:{value:'TEST-MED-1'},rni:{value:'TEST-NUR-1'}});
      ['d','n','p'].forEach(suffix => {
        fields['rid-'+suffix] = {id:'rid-'+suffix,files:[{name:'synthetic-id.pdf'}]};
        fields['rid-type-'+suffix] = {value:documentType};
      });
      fields['pf-id'] = {files:[{name:'synthetic-id.pdf'}]};
      fields['pf-id-type'] = {value:documentType};
      fields['pf-id-status'] = {textContent:''};
      fields['rwa'] = {value:'+237 600 000 000'};
      fields['rwa-consent'] = {checked:false};
      const context = {
        RROLE:role, CU:{}, CP:'dashboard', DB:{users:[],consents:[]},
        ApiState:{enabled:true}, noAccounts:()=>false,
        notifyPatientActivity:jest.fn(),
        $:id=>fields[id] || {value:'Synthetic example',checked:true},
        t:key=>key, amsg:jest.fn(), validConsultationFee:()=>true,
        tsNow:()=>'test timestamp', todayD:()=>'2026-10-07', nextHfaId:()=>'test-id',
        log:jest.fn(), goApp:jest.fn(), navigate:jest.fn(), swtTab:jest.fn(), closeMo:jest.fn(),
        FileReader:jest.fn().mockImplementation(() => ({
          readAsDataURL() { this.result='data:application/pdf;base64,dGVzdA=='; this.onload(); }
        })),
      };
      vm.createContext(context);
      // Registration goes to the HFA server; DB.users here records what would be sent.
      context.backendRegister = jest.fn(user => context.DB.users.push(user));
      ['normalizeWhatsAppNumber','doReg','finishReg','queueAccountDocuments','saveIdUpload','idDocumentTypeOptions','idVerificationCard'].forEach(name => {
        const source = content.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
        expect(source).not.toBeNull();
        vm.runInContext(source[0], context);
      });
      return {context,fields};
    }

    test.each(['doctor','nurse','patient','pharmacist'])('defers identity documents for %s signup', role => {
      const {context} = uploadContext(role, '');
      context.doReg();
      expect(context.backendRegister).toHaveBeenCalledTimes(1);
      expect(context.FileReader).not.toHaveBeenCalled();
      expect(context.DB.users[0]).not.toHaveProperty('idDocumentData');
      expect(context.DB.users[0]).not.toHaveProperty('idDocumentType');
    });

    test.each(['doctor','nurse','patient','pharmacist'])('does not upload identity documents during %s signup', role => {
      const {context} = uploadContext(role, 'passport');
      context.doReg();
      expect(context.DB.users[0]).not.toHaveProperty('idDocumentType');
      expect(context.FileReader).not.toHaveBeenCalled();
    });

    test.each(['','unsupported','drivers_license'])('blocks profile uploads with invalid ID type %s', documentType => {
      const {context,fields} = uploadContext('patient', documentType);
      context.saveIdUpload();
      expect(fields['pf-id-status'].textContent).toBe('id_type_required');
      expect(context.FileReader).not.toHaveBeenCalled();
      expect(context.CU.idDocumentType).toBeUndefined();
    });

    test.each(['national_id','passport'])('saves and displays profile ID type %s', async documentType => {
      const {context} = uploadContext('patient', documentType);
      context.CU.idDocumentType = 'passport';
      await context.saveIdUpload();
      expect(context.CU).toMatchObject({idDocumentType:documentType,idDocumentName:'synthetic-id.pdf',idVerificationStatus:'pending'});
      expect(context.idVerificationCard()).toContain('id_type_'+documentType);
      expect(context.idDocumentTypeOptions(documentType)).toContain(`value="${documentType}" selected`);
    });

    test('requires a file and leaves the existing ID unchanged', () => {
      const {context,fields} = uploadContext();
      context.CU.idDocumentType = 'national_id';
      fields['pf-id'].files = [];
      context.saveIdUpload();
      expect(fields['pf-id-status'].textContent).toBe('id_required');
      expect(context.CU.idDocumentType).toBe('national_id');
      expect(context.FileReader).not.toHaveBeenCalled();
    });

    test.each(['doctor','nurse','patient','pharmacist'])('does not collect ID type during %s signup', role => {
      const {context}=uploadContext(role,'drivers_license');
      context.doReg();
      expect(context.backendRegister).toHaveBeenCalledTimes(1);
      expect(context.FileReader).not.toHaveBeenCalled();
    });

    test('offers only national ID card and passport', () => {
      const {context}=uploadContext();
      const options=context.idDocumentTypeOptions();
      expect(options).toContain('value="national_id"');
      expect(options).toContain('value="passport"');
      expect(options).not.toContain('drivers_license');
      expect(content).not.toContain('id_type_drivers_license');
    });
  });

  test('filters patients by surname initial and sorts by surname', () => {
    const context={};
    vm.createContext(context);
    ['patientSurname','filterPatientsByInitial'].forEach(name=> {
      vm.runInContext(content.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0],context);
    });
    const patients=[{name:'Emmanuel Tabe'},{name:'Joseph Fon'},{name:'Carine Mbeki'},{name:'Jane Doe',lastName:'Émile'}];
    expect(context.filterPatientsByInitial(patients,'F').map(patient=>patient.name)).toEqual(['Joseph Fon']);
    expect(context.filterPatientsByInitial(patients,'E').map(patient=>patient.name)).toEqual(['Jane Doe']);
    expect(context.filterPatientsByInitial(patients,'').map(patient=>patient.name)).toEqual(['Jane Doe','Joseph Fon','Carine Mbeki','Emmanuel Tabe']);
    expect(context.filterPatientsByInitial(patients,'Z')).toHaveLength(0);
  });

  describe('appointment-only calls and future alerts', () => {
    function communicationContext() {
      const doctor={id:'doc1',role:'doctor',name:'Synthetic Doctor'}, patient={id:'pat1',role:'patient',phone:'+237600000000'};
      const appointment={id:'apt-test',doctorId:'doc1',patientId:'pat1',nurseId:'nur1',date:'2030-01-02',time:'10:00',durationMinutes:30,mode:'video',status:'scheduled'};
      const clock={now:new Date('2030-01-02T10:15+01:00').getTime()};
      const context={CU:patient,SC:doctor,LANG:'en',tv:value=>value,DB:{appointments:[appointment],whatsappAlerts:[],notifications:[]},
        ApiState:{enabled:false},CALL_GRACE_MS:15*60000,
        Date:class extends Date { static now() { return clock.now; } },
        G:id=>id==='doc1'?doctor:id==='pat1'?patient:null,
        t:key=>key,tsNow:()=>'test time',notifyUser:jest.fn(),fetch:jest.fn(),alert:jest.fn(),$:jest.fn(),
        convBetween:()=>[],RCOL:{},ini:()=>'SD',IC:{send:'send'},hx:value=>String(value??''),
      };
      vm.createContext(context);
      ['appointmentCallAllowed','startVC','startVoiceCall','normalizeWhatsAppNumber','queuePatientWhatsAppAlert','notifyUser','notifyPatientActivity','notifyPatientAccountChange','prepareDoctorReplyAlert','chatView'].forEach(name=>{
        vm.runInContext(content.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0],context);
      });
      context.notifyUser=jest.fn(context.notifyUser);
      return {context,doctor,patient,appointment,clock};
    }

    test.each([['09:44',false],['09:45',true],['10:29',true],['10:45',true],['10:46',false]])('allows calls at %s (Cameroon time) from 15 minutes before to 15 minutes after the appointment, like the server', (time,allowed)=>{
      const {context,clock}=communicationContext();
      clock.now=new Date('2030-01-02T'+time+'+01:00').getTime();
      expect(context.appointmentCallAllowed('apt-test','doc1','video')).toBe(allowed);
    });

    test('blocks wrong contacts, call modes and participants', ()=>{
      const {context}=communicationContext();
      expect(context.appointmentCallAllowed('apt-test','doc2','video')).toBe(false);
      expect(context.appointmentCallAllowed('apt-test','doc1','voice')).toBe(false);
      context.CU={id:'pat2',role:'patient'};
      expect(context.appointmentCallAllowed('apt-test','doc1','video')).toBe(false);
      context.CU=null;
      expect(context.appointmentCallAllowed('apt-test','doc1','video')).toBe(false);
    });

    test('doctors can call only their appointment patient and completed appointments are blocked', ()=>{
      const {context,doctor,appointment}=communicationContext();
      context.CU=doctor;
      expect(context.appointmentCallAllowed('apt-test','pat1','video')).toBe(true);
      appointment.status='completed';
      expect(context.appointmentCallAllowed('apt-test','pat1','video')).toBe(false);
    });

    test('direct contact calls cannot bypass appointment checks', ()=>{
      const {context}=communicationContext();
      context.startVC('doc1');
      context.startVoiceCall('doc1');
      expect(context.alert).toHaveBeenCalledTimes(2);
      expect(context.$).not.toHaveBeenCalled();
    });

    test('conversation markup has no voice or video call controls', ()=>{
      const {context}=communicationContext();
      const html=context.chatView();
      expect(html).not.toContain('startVC');
      expect(html).not.toContain('startVoiceCall');
      expect(html).toContain('sendMsg()');
    });

    test('doctor replies create unsent generic alerts without clinical text', ()=>{
      const {context}=communicationContext();
      context.prepareDoctorReplyAlert({id:'message-test',from:'doc1',to:'pat1',text:'Synthetic clinical details'});
      expect(context.notifyUser).toHaveBeenCalledWith('pat1','doctor_reply_alert','Communications',{messageId:'message-test',doctorId:'doc1'});
      expect(context.DB.whatsappAlerts[0]).toMatchObject({patientId:'pat1',phone:'+237600000000',status:'integration_pending',requiresConsent:true,template:'doctor_reply_available'});
      expect(JSON.stringify(context.DB.whatsappAlerts)).not.toContain('Synthetic clinical details');
      expect(context.fetch).not.toHaveBeenCalled();
    });

    test('patient activity creates a single automated no-reply alert and login link', ()=>{
      const {context}=communicationContext();
      context.notifyUser('pat1','Synthetic private clinical details','Lab Results',{labResultId:'lab-test'});
      expect(context.DB.notifications).toHaveLength(1);
      expect(context.DB.whatsappAlerts).toHaveLength(1);
      expect(context.DB.whatsappAlerts[0]).toMatchObject({template:'profile_activity_available',message:'patient_activity_no_reply',sender:'HFA SilverStrong',replyAllowed:false,loginUrl:'https://healthyfutureafrica.github.io/hfa-silverstrong/',status:'integration_pending'});
      expect(JSON.stringify(context.DB.whatsappAlerts)).not.toContain('Synthetic private clinical details');
      expect(context.fetch).not.toHaveBeenCalled();
    });

    test.each(['Appointments','Medical Records','Care Notes','Care Coordination','Billing','Home Visits','Urgent Care','Account'])('%s activity generates a generic alert without private data', resource=>{
      const {context}=communicationContext();
      context.notifyPatientActivity('pat1',resource,{notes:'Private clinical content',diagnosis:'Private diagnosis'});
      expect(context.DB.whatsappAlerts).toHaveLength(1);
      expect(context.DB.whatsappAlerts[0]).toMatchObject({message:'patient_activity_no_reply',replyAllowed:false,status:'integration_pending'});
      expect(JSON.stringify(context.DB.whatsappAlerts)).not.toContain('Private');
    });

    test('provider activity does not create a patient WhatsApp alert', ()=>{
      const {context}=communicationContext();
      context.notifyUser('doc1','Provider-only activity','Lab Results');
      expect(context.DB.notifications).toHaveLength(1);
      expect(context.DB.whatsappAlerts).toHaveLength(0);
    });

    test('alerts use the dedicated WhatsApp number and recorded opt-in', ()=>{
      const {context,patient}=communicationContext();
      patient.whatsappNumber='+237 611 111 111';
      patient.whatsappNotificationsConsent=true;
      context.prepareDoctorReplyAlert({id:'message-test',from:'doc1',to:'pat1'});
      expect(context.DB.whatsappAlerts[0]).toMatchObject({phone:'+237611111111',requiresConsent:false,status:'integration_pending'});
    });

    test('account changes prepare generic unsent alerts and in-app notices', ()=>{
      const {context}=communicationContext();
      context.notifyPatientAccountChange('pat1','account_suspended');
      expect(context.notifyUser).toHaveBeenCalledWith('pat1','account_updated_alert','Account',{change:'account_suspended'});
      expect(context.DB.whatsappAlerts[0]).toMatchObject({template:'account_update_available',change:'account_suspended',requiresConsent:true,status:'integration_pending'});
      expect(context.fetch).not.toHaveBeenCalled();
    });

    test('missing phone still produces an in-app notice but no WhatsApp record', ()=>{
      const {context,patient}=communicationContext();
      patient.phone='';
      context.prepareDoctorReplyAlert({id:'message-test',from:'doc1',to:'pat1'});
      expect(context.notifyUser).toHaveBeenCalled();
      expect(context.DB.whatsappAlerts).toHaveLength(0);
    });

    test('patient replies tell the doctor in the app but queue no doctor-to-patient alert', ()=>{
      const {context}=communicationContext();
      context.prepareDoctorReplyAlert({id:'message-test',from:'pat1',to:'doc1'});
      expect(context.notifyUser).toHaveBeenCalledWith('doc1','patient_activity_no_reply','Communications',{messageId:'message-test'});
      expect(context.DB.whatsappAlerts).toHaveLength(0);
    });
  });

  describe('doctor photo moderation', () => {
    function photoContext() {
      const doctor={id:'doc1',role:'doctor',name:'Synthetic Doctor'};
      const fields={'doctor-photo-file':{files:[{type:'image/png',size:1000}]},'doctor-photo-status':{textContent:''}};
      const canvas={getContext:()=>({drawImage:jest.fn()}),toDataURL:()=>'data:image/jpeg;base64,dGVzdA=='};
      const context={CU:doctor,G:()=>doctor,$:id=>fields[id],t:key=>key,tsNow:()=>'test time',log:jest.fn(),navigate:jest.fn(),closeMo:jest.fn(),buildSidebar:jest.fn(),CP:'dashboard',
        document:{createElement:()=>canvas},
        Image:class { constructor() { this.naturalWidth=960;this.naturalHeight=720; } set src(value) { this.onload(); } },
        FileReader:jest.fn().mockImplementation(()=>({readAsDataURL() { this.result='data:image/png;base64,dGVzdA==';this.onload(); }})),
      };
      vm.createContext(context);
      ['approvedDoctorPhoto','saveDoctorPhoto','reviewDoctorPhoto'].forEach(name=>{
        vm.runInContext(content.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0],context);
      });
      return {context,doctor,fields,canvas};
    }

    test('resizes the upload and keeps it hidden until admin approval', ()=>{
      const {context,doctor,canvas}=photoContext();
      context.saveDoctorPhoto();
      expect(canvas.width).toBe(480);
      expect(canvas.height).toBe(360);
      expect(doctor.doctorPhotoSubmission.status).toBe('pending');
      expect(context.approvedDoctorPhoto(doctor)).toBeNull();
      context.CU={id:'adm1',role:'admin'};
      context.reviewDoctorPhoto(doctor.id,true);
      expect(context.approvedDoctorPhoto(doctor)).toBe('data:image/jpeg;base64,dGVzdA==');
      expect(doctor.doctorPhoto.reviewedBy).toBe('adm1');
    });

    test('doctors cannot approve their own picture', ()=>{
      const {context,doctor}=photoContext();
      context.saveDoctorPhoto();
      context.reviewDoctorPhoto(doctor.id,true);
      expect(doctor.doctorPhotoSubmission.status).toBe('pending');
      expect(context.approvedDoctorPhoto(doctor)).toBeNull();
    });

    test('rejected replacement retains the previously approved portrait', ()=>{
      const {context,doctor}=photoContext();
      doctor.doctorPhoto={status:'approved',data:'data:image/jpeg;base64,b2xk'};
      context.saveDoctorPhoto();
      expect(context.approvedDoctorPhoto(doctor)).toBe('data:image/jpeg;base64,b2xk');
      context.CU={id:'adm1',role:'admin'};
      context.reviewDoctorPhoto(doctor.id,false);
      expect(doctor.doctorPhotoSubmission.status).toBe('rejected');
      expect(context.approvedDoctorPhoto(doctor)).toBe('data:image/jpeg;base64,b2xk');
    });

    test.each([{type:'image/svg+xml',size:100},{type:'image/png',size:3*1024*1024}])('rejects unsupported or oversized files %j', file=>{
      const {context,doctor,fields}=photoContext();
      fields['doctor-photo-file'].files=[file];
      context.saveDoctorPhoto();
      expect(fields['doctor-photo-status'].textContent).toBe('photo_file_required');
      expect(context.FileReader).not.toHaveBeenCalled();
      expect(doctor.doctorPhotoSubmission).toBeUndefined();
    });

    test('patient accounts cannot upload doctor pictures', ()=>{
      const {context}=photoContext();
      context.CU={id:'pat1',role:'patient'};
      context.saveDoctorPhoto();
      expect(context.FileReader).not.toHaveBeenCalled();
    });
  });

  describe('appointment rescheduling', () => {
    function rescheduleContext(role='patient') {
      const appointment={id:'apt-test',patientId:'pat1',doctorId:'doc1',date:'2030-01-02',time:'10:00',durationMinutes:30,status:'scheduled'};
      const fields={'rs-date':{value:'2030-01-03'},'rs-time':{value:'11:00'},'rs-duration':{value:'45'},'rs-reason':{value:'Synthetic emergency'},'rs-method':{value:'card'},'rs-status':{textContent:''},'rs-confirm':{disabled:false}};
      const payment={};
      ['from','amount','currency','purpose','method','meta'].forEach(name=>{payment[name]=jest.fn().mockReturnValue(payment);});
      payment.process=jest.fn().mockResolvedValue({id:'pay-test',status:'completed'});
      const context={
        $:id=>fields[id],t:key=>key,CU:{id:role==='doctor'?'doc1':'pat1',role},DB:{appointments:[appointment]},
        notifyPatientActivity:jest.fn(),
        ReschedulePolicy:{patientFee:5,currency:'USD'},Payment:{create:jest.fn().mockReturnValue(payment)},
        Date:class extends Date { static now() { return new Date('2030-01-01T00:00').getTime(); } },
        tsNow:()=>'test time',log:jest.fn(),closeMo:jest.fn(),navigate:jest.fn(),CP:'appointments',
      };
      vm.createContext(context);
      ['canRescheduleAppointment','appointmentScheduleError','confirmReschedule'].forEach(name=>{
        vm.runInContext(content.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0],context);
      });
      return {context,appointment,fields,payment};
    }

    test('charges patients USD 5 and records the reschedule history', async()=>{
      const {context,appointment,payment}=rescheduleContext();
      await context.confirmReschedule(appointment.id);
      expect(payment.amount).toHaveBeenCalledWith(5);
      expect(payment.currency).toHaveBeenCalledWith('USD');
      expect(appointment).toMatchObject({date:'2030-01-03',time:'11:00',durationMinutes:45});
      expect(appointment.reschedules[0]).toMatchObject({previousDate:'2030-01-02',fee:5,paymentId:'pay-test',requestedRole:'patient'});
      expect(context.canRescheduleAppointment(appointment)).toBe(true);
    });

    test('doctor rescheduling is free', async()=>{
      const {context,appointment}=rescheduleContext('doctor');
      await context.confirmReschedule(appointment.id);
      expect(context.Payment.create).not.toHaveBeenCalled();
      expect(appointment.reschedules[0]).toMatchObject({fee:0,paymentId:null,requestedRole:'doctor'});
    });

    test.each(['failed','rejected'])('payment %s preserves the appointment and releases the reservation', async result=>{
      const {context,appointment,payment,fields}=rescheduleContext();
      if (result==='failed') payment.process.mockResolvedValue({status:'failed'});
      else payment.process.mockRejectedValue(new Error('Synthetic failure'));
      await context.confirmReschedule(appointment.id);
      expect(appointment.date).toBe('2030-01-02');
      expect(appointment.reschedules).toBeUndefined();
      expect(appointment.rescheduleReservation).toBeUndefined();
      expect(fields['rs-status'].textContent).toBe('payment_failed');
    });

    test('blocks another patient from rescheduling', async()=>{
      const {context,appointment}=rescheduleContext();
      context.CU.id='pat2';
      await context.confirmReschedule(appointment.id);
      expect(context.Payment.create).not.toHaveBeenCalled();
      expect(appointment.date).toBe('2030-01-02');
    });

    test('blocks conflicting reschedules before payment', async()=>{
      const {context,appointment,fields}=rescheduleContext();
      context.DB.appointments.push({id:'other',patientId:'pat2',doctorId:'doc1',date:'2030-01-03',time:'11:15',durationMinutes:30,status:'scheduled'});
      await context.confirmReschedule(appointment.id);
      expect(fields['rs-status'].textContent).toBe('booking_conflict');
      expect(context.Payment.create).not.toHaveBeenCalled();
    });

    test('reserves the new slot and prevents duplicate payment while processing', async()=>{
      const {context,appointment,payment}=rescheduleContext();
      let finishPayment;
      payment.process.mockReturnValue(new Promise(resolve=>{finishPayment=resolve;}));
      const pending=context.confirmReschedule(appointment.id);
      expect(context.appointmentScheduleError('pat2','doc1','2030-01-03','11:15',30)).toBe('booking_conflict');
      await context.confirmReschedule(appointment.id);
      expect(payment.process).toHaveBeenCalledTimes(1);
      finishPayment({id:'pay-test',status:'completed'});
      await pending;
      expect(appointment.rescheduleReservation).toBeUndefined();
    });
  });

  describe('consultation scheduling', () => {
    function bookingContext() {
      const fields = {};
      const values = {'bk-d':'2030-01-02','bk-t2':'10:00','bk-duration':'30','bk-n':'Synthetic consultation',
        'ap-p':'pat1','ap-dt':'2030-01-02','ap-tm':'10:00','ap-duration':'30','ap-md':'video','ap-ty':'consultation','ap-nt':'Synthetic consultation'};
      Object.entries(values).forEach(([id,value]) => { fields[id]={value}; });
      fields['bk-error']={textContent:''};
      fields['ap-error']={textContent:''};
      const context = {
        $:id=>fields[id], t:key=>key, G:()=>({assignedNurse:'nur1'}),
        notifyPatientActivity:jest.fn(), notifyUser:jest.fn(),
        CU:{id:'pat1',role:'patient',assignedDoctor:null}, BOOKDOC:'doc1', APTMODE:'video', APTSERVICE:'PC-VIRTUAL',
        BOOKING_TRIAGE:{id:'triage-case-1',level:'routine',summary:'SLY screening summary'}, CP:'appointments',
        DB:{appointments:[]}, VIRTUAL_SERVICES:[{code:'PC-VIRTUAL',name:'Virtual primary care'}],
        Date:class extends Date { static now() { return new Date('2030-01-01T00:00').getTime(); } },
        log:jest.fn(), closeMo:jest.fn(), navigate:jest.fn(),
      };
      vm.createContext(context);
      ['appointmentScheduleError','saveBooking','saveApt','notifyAppointmentTeam'].forEach(name => {
        const source=content.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'));
        expect(source).not.toBeNull();
        vm.runInContext(source[0], context);
      });
      return {context,fields};
    }

    test.each([['patient',30],['patient',45],['doctor',30],['doctor',45]])('%s booking stores a %i-minute consultation', (role,duration) => {
      const {context,fields}=bookingContext();
      if (role==='doctor') {
        context.CU={id:'doc1',role:'doctor'};
        fields['ap-duration'].value=String(duration);
        context.saveApt();
      } else {
        fields['bk-duration'].value=String(duration);
        context.saveBooking();
      }
      expect(context.DB.appointments[0]).toMatchObject({patientId:'pat1',doctorId:'doc1',date:'2030-01-02',time:'10:00',durationMinutes:duration,status:'scheduled'});
      if (role==='doctor') expect(context.notifyPatientActivity).toHaveBeenCalledWith('pat1','Appointments');
      else {
        // The patient's booking also tells the doctor (this test patient has no nurse).
        expect(context.notifyPatientActivity).toHaveBeenCalledWith('pat1','Appointments',{appointmentId:context.DB.appointments[0].id});
        expect(context.notifyUser.mock.calls.map(call=>call[0])).toEqual(['doc1']);
      }
      expect(context.closeMo).toHaveBeenCalled();
    });

    test.each(['patient','doctor'])('%s booking requires an explicit duration', role => {
      const {context,fields}=bookingContext();
      if (role==='doctor') {
        context.CU={id:'doc1',role:'doctor'};
        fields['ap-duration'].value='';
        context.saveApt();
      } else {
        fields['bk-duration'].value='';
        context.saveBooking();
      }
      expect(fields[role==='doctor'?'ap-error':'bk-error'].textContent).toBe('duration_required');
      expect(context.DB.appointments).toHaveLength(0);
      expect(context.closeMo).not.toHaveBeenCalled();
      if (role==='patient') expect(context.CU.assignedDoctor).toBeNull();
    });

    test.each([
      ['', '10:00',30,'booking_required'],
      ['2030-01-02','',30,'booking_required'],
      ['2029-12-31','10:00',30,'booking_future'],
      ['2030-01-01','00:00',30,'booking_future'],
      ['2030-02-30','10:00',30,'booking_future'],
      ['2030-01-02','25:00',30,'booking_future'],
      ['2030-01-02','10:00',60,'duration_required'],
    ])('validates date %s, time %s and duration %i', (date,time,duration,error) => {
      const {context}=bookingContext();
      expect(context.appointmentScheduleError('pat1','doc1',date,time,duration)).toBe(error);
    });

    test.each([
      ['pat2','doc1','10:15',30,'booking_conflict'],
      ['pat1','doc2','10:15',30,'booking_conflict'],
      ['pat1','doc1','09:45',30,'booking_conflict'],
      ['pat1','doc1','09:30',30,''],
      ['pat1','doc1','10:45',30,''],
      ['pat2','doc2','10:00',45,''],
    ])('checks full time intervals for patient %s and doctor %s at %s', (patientId,doctorId,time,duration,error) => {
      const {context}=bookingContext();
      context.DB.appointments.push({patientId:'pat1',doctorId:'doc1',date:'2030-01-02',time:'10:00',durationMinutes:45,status:'scheduled'});
      expect(context.appointmentScheduleError(patientId,doctorId,'2030-01-02',time,duration)).toBe(error);
    });

    test('checks overlap across midnight and ignores cancelled appointments', () => {
      const {context}=bookingContext();
      const existing={patientId:'pat1',doctorId:'doc1',date:'2030-01-02',time:'23:45',durationMinutes:45,status:'scheduled'};
      context.DB.appointments.push(existing);
      expect(context.appointmentScheduleError('pat2','doc1','2030-01-03','00:15',30)).toBe('booking_conflict');
      existing.status='cancelled';
      expect(context.appointmentScheduleError('pat2','doc1','2030-01-03','00:15',30)).toBe('');
    });

    test('prevents conflicting bookings without changing doctor assignment', () => {
      const {context,fields}=bookingContext();
      context.DB.appointments.push({patientId:'pat2',doctorId:'doc1',date:'2030-01-02',time:'10:00',durationMinutes:45,status:'scheduled'});
      context.saveBooking();
      expect(fields['bk-error'].textContent).toBe('booking_conflict');
      expect(context.DB.appointments).toHaveLength(1);
      expect(context.CU.assignedDoctor).toBeNull();
      expect(context.closeMo).not.toHaveBeenCalled();
    });
  });

  test('shows only the HFA copyright on the app and language picker', () => {
    expect(content).toContain('<footer class="creator-credit" aria-label="Copyright"');
    expect(content).toContain('class="creator-credit creator-credit--picker"');
    expect((content.match(/class="creator-label">&copy; Healthy Future Africa \(HFA\)/g) || []).length).toBe(2);
    expect(content).not.toContain('creator-name');
    expect(content).not.toContain('creator-monogram');
  });

  test('includes the patient provider rating section', () => {
    expect(content).toContain('Rate Your Care Team');
    expect(content).toContain('function renderProviderRatings');
    expect(content).toContain('function saveRating');
    expect(content).toContain('name="provider-rating"');
  });

  test('includes expanded doctor specialties', () => {
    expect(content).toContain('<option value="Physiotherapy">Physiotherapy</option>');
    expect(content).toContain('<option value="Psychiatry">Psychiatry</option>');
    expect(content).toContain('<option value="Clinical Psychology">Clinical Psychology</option>');
    expect(content).toContain("const SPECIALTIES = [");
    expect(content).toContain("'Mental Health'");
    expect(content).toContain('id="rsp" required');
  });

  test('includes nursing specialties across nurse onboarding and profiles', () => {
    expect(content).toContain('id="rns"');
    expect(content).toContain('Psychiatric and Mental Health Nursing');
    expect(content).toContain('const NURSE_SPECIALTIES = [');
    expect(content).toContain('id="au-ns"');
    expect(content).toContain("specialty:text('specialty')");
    expect(content).toContain('id="rns" required');
    expect(content).toContain("Please select your medical specialty.");
    expect(content).toContain("Please select your nursing specialty.");
  });

  test('includes standards-aware virtual care data', () => {
    expect(content).toContain('const VIRTUAL_SERVICES = [');
    expect(content).toContain("code:'MENTAL-VIRTUAL'");
    expect(content).toContain("code:'PHYSIO-VIRTUAL'");
    expect(content).toContain("encounterClass:'VR'");
    expect(content).toContain('function showBookApt(serviceCode=');
  });

  test('includes patient safety and longitudinal care workflows', () => {
    expect(content).toContain('function showTriage');
    expect(content).toContain('function submitTriage');
    expect(content).toContain('triageCases: []');
    expect(content).toContain('function renderCarePlan');
    expect(content).toContain('carePlans: [');
    expect(content).toContain('Call your local emergency number');
  });

  test('includes multi-admin governance controls', () => {
    expect(content).toContain("id:'mgr-a',l:()=>t('administrators')");
    expect(content).toContain('function renderAdminControl');
    expect(content).toContain('function renderIntegrations');
    expect(content).toContain('function renderTriageQueue');
    expect(content).toContain('function renderSafety');
    expect(content).toContain("role==='admin'?{adminRole:");
  });

  test('offers the published public-web test sign-ins without built-in clinical records or backend demo auth', () => {
    const db = content.match(/^const DB = \{[^]*?^\};/m)[0];
    expect(db).toContain('users: WEB_DEMO_USERS.map');
    for (const key of ['appointments', 'messages', 'careNotes', 'carePlans', 'consents', 'subscriptions', 'homeVisits', 'auditLogs']) expect(db).toContain(`${key}: []`);
    for (const email of ['anwosu@hfa.org', 'kasante@hfa.org', 'fdiallo@hfa.org', 'bosei@hfa.org', 'lab@hfa.org', 'pharmacy@hfa.org', 'etabe@gmail.com', 'cmbeki@yahoo.com', 'jfon@gmail.com']) {
      expect(content).toContain(`email:'${email}'`);
      expect(content).toContain(`'${email}':`);
    }
    expect(content).toContain("passwordHash:'pbkdf2-sha256$");
    expect(content).toContain('const staticDemoAvailable = () => !ApiState.loading && (noAccounts() || ApiState.offline || ApiState.failed)');
    expect(content).toContain('function fillDemoLogin(email)');
    expect(content).toContain("function tryDemoLogin(email)");
    expect(content).toContain("onclick=\"tryDemoLogin('etabe@gmail.com')\"");
    for (const password of ['Doctor@123', 'Nurse@123', 'Lab@123', 'Pharmacist@123', 'Patient@123']) expect(content).toContain(password);
    expect(content).toContain('Do not enter real health information');
    expect(content).not.toContain('/api/auth/demo');
    expect(content).toContain("if (ApiState.enabled && !ApiState.offline && !ApiState.failed) { backendLogin");
  });

  test('accepts each published password only for its salted synthetic web account', async () => {
    const fixtures = content.match(/const WEB_DEMO_USERS = \[[\s\S]*?\n\];/)[0];
    const passwords = content.match(/const WEB_DEMO_PASSWORDS = \{[\s\S]*?\n\};/)[0];
    const matcher = content.match(/^async function demoPasswordMatches\(user, password\) \{[\s\S]*?^\}/m)[0];
    const context = { crypto: webcrypto, atob, TextEncoder, Uint8Array };
    const results = await vm.runInNewContext(`${fixtures}\n${passwords}\n${matcher}\nPromise.all([...WEB_DEMO_USERS.map(user=>demoPasswordMatches(user,WEB_DEMO_PASSWORDS[user.email])),demoPasswordMatches(WEB_DEMO_USERS[0],'wrong-password')])`, context);
    expect([...results]).toEqual([true, true, true, true, true, true, true, true, true, false]);
  });

  test('prefills role-specific demo credentials and Try Demo starts Emmanuel Tabe’s session', () => {
    const fixtures = content.match(/const WEB_DEMO_USERS = \[[\s\S]*?\n\];/)[0];
    const passwords = content.match(/const WEB_DEMO_PASSWORDS = \{[\s\S]*?\n\};/)[0];
    const fill = content.match(/^function fillDemoLogin\(email\) \{[\s\S]*?^\}/m)[0];
    const quick = content.match(/^function tryDemoLogin\(email\) \{[\s\S]*?^\}/m)[0];
    const fields = { le:{value:''}, lp:{value:''}, amsg:{innerHTML:''} };
    const context = {
      staticDemoAvailable:()=>true,
      setRole:jest.fn(),
      $:id=>fields[id],
      doLogin:jest.fn(),
    };
    vm.createContext(context);
    vm.runInContext(`${fixtures}\n${passwords}\nconst DB={users:WEB_DEMO_USERS};\n${fill}\n${quick}`,context);

    context.fillDemoLogin('lab@hfa.org');
    expect(context.setRole).toHaveBeenCalledWith('labtech');
    expect(fields.le.value).toBe('lab@hfa.org');
    expect(fields.lp.value).toBe('Lab@123');
    context.tryDemoLogin('etabe@gmail.com');
    expect(fields.le.value).toBe('etabe@gmail.com');
    expect(fields.lp.value).toBe('Patient@123');
    expect(context.doLogin).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['remembered backend is offline',{getItem:()=> '1'},'offline'],
    ['backend initialization fails before first contact',{getItem:()=>null},'failed'],
  ])('keeps demo sign-in working when %s', async (_scenario,storage,unavailableState) => {
    const fixtures = content.match(/const WEB_DEMO_USERS = \[[\s\S]*?\n\];/)[0];
    const database = content.match(/^const DB = \{[^]*?^\};/m)[0];
    const initialize = content.match(/^async function initializeBackend\(\) \{[\s\S]*?^\}/m)[0];
    const helpers = content.match(/^const noAccounts = \(\) =>[\s\S]*?^const demoAccountForRole = .*?;$/m)[0];
    const login = content.match(/^function doLogin\(\) \{[\s\S]*?^\}/m)[0];
    const fields = { le:{value:'anwosu@hfa.org'}, lp:{value:'Doctor@123'}, amsg:{innerHTML:''} };
    const context = {
      location:{protocol:'https:',hostname:'example.org'}, AbortSignal,
      fetch:jest.fn().mockRejectedValue(new Error('offline')),
      localStorage:storage,
      ApiState:{loading:false,enabled:false,offline:false,failed:false},
      updateStaticHTML:jest.fn(), updateDemoLoginCard:jest.fn(),
      $:id=>fields[id], document:{querySelector:()=>null},
      demoPasswordMatches:jest.fn().mockResolvedValue(true),
      backendLogin:jest.fn(), goApp:jest.fn(), log:jest.fn(), t:key=>key,
    };
    vm.createContext(context);
    vm.runInContext(`${fixtures}\n${database}\n${initialize}\n${helpers}\nlet RROLE='doctor';\n${login}`,context);

    await context.initializeBackend();
    expect(context.ApiState[unavailableState]).toBe(true);
    expect(vm.runInContext('DB.users.map(user=>user.email)',context)).toContain('anwosu@hfa.org');
    expect(vm.runInContext('staticDemoAvailable()',context)).toBe(true);
    vm.runInContext('doLogin()',context);
    await new Promise(resolve=>setTimeout(resolve,0));

    expect(context.demoPasswordMatches).toHaveBeenCalledWith(
      expect.objectContaining({email:'anwosu@hfa.org',demoOnly:true}),
      'Doctor@123'
    );
    expect(context.backendLogin).not.toHaveBeenCalled();
    expect(context.goApp).toHaveBeenCalled();
  });

  test('shows only true facts: no invented figures, placeholder contacts or made-up IP addresses', () => {
    for (const text of ['500+', 'Patients Served', '99.9%', '@example.invalid', '+237 677 000 1', "'192.168.'+", 'HIPAA-Grade']) expect(content).not.toContain(text);
    expect(content).toContain("const HFA_CONTACT_EMAIL = 'healthyfutureafrica@gmail.com';");
  });

  test('a refused sign-up says why where the person is looking (not off-screen above the form)', () => {
    expect(content).toContain("box.scrollIntoView?.({block:'center',behavior:'smooth'});");
    expect(content).toContain('} catch(error) { amsg(registrationProblem(error)); }');
    expect(content).not.toContain("$('amsg').textContent=");
    expect(content).toContain("exists_hint:'Each email and phone number can have only one account");
  });

  test('the app can be installed on a phone like a native app', () => {
    expect(content).toContain('<link rel="manifest" href="manifest.webmanifest">');
    expect(content).toContain('<link rel="apple-touch-icon" href="assets/apple-touch-icon.png">');
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.webmanifest'), 'utf8'));
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    for (const icon of manifest.icons) expect(fs.existsSync(path.join(__dirname, '..', icon.src))).toBe(true);
    expect(manifest.icons.map(icon => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-static.js'), 'utf8')).toContain("'manifest.webmanifest'");
    expect(fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8')).toContain('COPY index.html manifest.webmanifest');
  });

  test('app activity is saved on the server and administrators see every registration with its history', () => {
    const logger = content.slice(content.indexOf('const log = (action, resource'), content.indexOf('const auditActionLabel'));
    expect(logger).toContain("apiRequest('/api/v1/activity-log','POST',body)");
    expect(logger).toContain('SERVER_LOGGED_ACTIONS.has(action)');
    expect(content).toContain("{id:'registrations',l:()=>t('registrations_nav'),i:'user'}");
    expect(content).toContain("else if (page==='registrations') renderRegistrations(pc);");
    expect(content).toContain("apiRequest('/api/v1/admin/accounts')");
    expect(content).toContain('apiRequest(`/api/v1/admin/audit?userId=${encodeURIComponent(userId)}&limit=1000`)');
    expect(content).toContain(`onclick="showUserActivity('\${u.id}')"`);
    expect(content).not.toContain('DB.auditLogs.slice(0,10)');
  });

  test('the Contact page has an About HFA Platform button that reveals the platform summary', () => {
    expect(content).toContain('onclick="toggleAboutHfa()" id="contact-about" aria-expanded="false" aria-controls="about-hfa">About HFA Platform</button>');
    expect(content).toContain('<section id="about-hfa" class="about-hfa hid"');
    for (const heading of ['Healthy Future Africa — Platform Summary', '<h2>The Problem</h2>', '<h2>The Solution</h2>', '<h2>Technical Architecture</h2>', '<h2>Subscription Model</h2>', '<h2>Projected Impact &amp; Investment</h2>', '<h2>Leadership</h2>']) {
      expect(content).toContain(heading);
    }
    expect(content).toContain('function toggleAboutHfa()');
    // The summary describes what the app really does.
    const about = content.slice(content.indexOf('<section id="about-hfa"'), content.indexOf('</section>', content.indexOf('<section id="about-hfa"')));
    expect(about).toContain('seven purpose-built portals');
    expect(about).toContain('<strong>Care — XAF 3,000/month (~USD 5):</strong> Everything in Essential, plus secure messaging and video and voice consultations');
    expect(about).toContain('<strong>Premium — XAF 10,000/month (~USD 16.67):</strong> Everything in Care, plus one nurse home visit per month');
    for (const claim of ['family accounts', 'Amazon Web Services', 'professional subscription', 'installable', 'TLS 1.3']) expect(about).not.toContain(claim);
  });

  test('provides public contact details and persistent donation information', () => {
    for (const text of [
      'id="contact-page"',
      'onclick="goContact()" id="lnd-contact"',
      'https://wa.me/237676698072',
      '+237 676698072',
      'https://wa.me/2349138841560',
      '+2349138841560',
      'mailto:csn@healthyfutureafrica.org',
      'mailto:healthyfutureafrica@gmail.com',
      'Chenfor Junction, Mile 1, Limbe, SW Region, Cameroon',
      '<details class="donate-dock">',
      'id="donate-support"',
      'id="donate-panel"',
      'id="donate-intro"',
      'class="donate-account"',
      'Support HFA',
      'HEALTHY FUTURE AFRICA',
      'UBA Cameroon',
      '16031000126',
      '10033',
      '05216',
      'CM21 10033 05216 16031000126 25',
      'UNAFCMCX',
    ]) expect(content).toContain(text);
  });

  test('uses the HFA logo asset across the app', () => {
    expect(fs.existsSync(path.join(__dirname, '..', 'assets', 'hfa-logo.svg'))).toBe(true);
    // The HFA logo is for HFA's own branding only; portals use their own icons.
    expect((content.match(/assets\/hfa-logo\.svg/g) || []).length).toBe(7); // includes the favicon, contact page, and registration header
    expect(content).not.toMatch(/id="lnd-pharmacist-card"[^]*?hfa-logo\.svg[^]*?id="lnd-pharmacist-title"/);
    expect(content).toContain('alt="HFA SilverStrong logo"');
  });

  test('offers a real public symptom check without an account', () => {
    expect(content).toContain('onclick="HFATriageUI.openPublic()" id="lnd-triage"');
  });

  test('includes bilingual legal privacy and confidentiality pages', () => {
    expect(content).toContain('function renderCompliance');
    expect(content).toContain('function renderPrivacy');
    expect(content).toContain('function renderConfidentiality');
    expect(content).toContain('Cameroon Law No. 2010/012');
    expect(content).toContain('GDPR-Aligned Architecture');
    expect(content).toContain('ANTIC Registration');
    expect(content).toContain('Right to Rectification');
    expect(content).toContain('Medical Records');
    expect(content).toContain('10 yr');
    expect(content).toContain('Medical secrecy is a professional and criminal obligation under Cameroon law');
    expect(content).toContain("log('INCIDENT_REPORT'");
    expect(content).toContain("log('CONFIDENTIALITY_PLEDGE'");
    expect(content).toContain("incident_report_action:'Signalement d\\'incident'");
    expect(content).toContain("confidentiality_pledge_action:'Engagement de confidentialité'");
  });

  test('keeps Compliance Centre out of patient navigation', () => {
    const patientNavigation = content.match(/  patient:\[([\s\S]*?)\r?\n  \],\r?\n};/);

    expect(patientNavigation?.[1]).toBeDefined();
    expect(patientNavigation?.[1]).not.toContain("id:'compliance'");
    expect(content).toContain("{id:'compliance',l:()=>t('compliance_nav'),i:'shield'}");
  });

  test('starts at language choice and lets users choose again', () => {
    expect(content).toContain("LANG_RETURN_SCREEN = 'land'");
    expect(content).toContain('function openLangPicker');
    expect(content).toContain('function restoreAfterLanguageChoice');
    expect(content).toContain("show('lang-pick')");
    expect(content).toContain('id="lnd-lang"');
    expect(content).toContain('id="auth-lang-btn"');
    expect(content).toContain('id="fh-lang"');
    expect(content).toContain('id="slb-pick"');
  });

  test('patients completing their profile can still open Subscriptions and Health coverage', () => {
    expect(content).toContain("(setupPage==='complete-profile' && CU.role==='patient') ? ['subscriptions','my-coverage']");
    expect(content).toContain('const payable = !isCurrent || !!sub.trial;');
    expect(content).toContain("&& !(r==='patient' && page==='my-coverage')) { page='security'; CP='security'; }");
    expect(content).toContain("...(r==='patient'?[{id:'subscriptions',l:()=>t('subscriptions'),i:'go'},...coverageItem]:[])");
  });
});
