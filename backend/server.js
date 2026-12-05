const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const { Store, hashPassword, verifyPassword, SESSION_TTL } = require('./store');
const { configuration, validSignature, MetaProvider } = require('./provider');
const { createMailer } = require('./mailer');
const { randomUUID } = require('node:crypto');
const { installFileRoutes, filesConfigured, fileMime, saveEncryptedFile, decodeFile } = require('./files');
const { installPharmacyRoutes } = require('./pharmacy');
const { retireDemoAccounts } = require('./retire-demo-accounts');
const { installAvatarRoutes, saveHealthRecord, withHealth } = require('./records');
const { healthProfile, recordWithConsentTimes, REGIONS } = require('./patient-profile');
const { installFacilityRoutes } = require('./facilities');
const { installAdminAccessRoutes, RETURN_COOKIE } = require('./admin-access');
const { installFamilyRoutes, RETURN_COOKIE: FAMILY_RETURN_COOKIE } = require('./family');
const { installAccountSecurity } = require('./account-security');
const { installPrivacyRoutes } = require('./privacy');
const { installTriageRoutes } = require('./triage');
const { aiConfigured } = require('./triage-ai');
const { WhatsAppTriage } = require('./whatsapp-triage');
const { installAiAssistRoutes } = require('./ai-assist');
const { installClinicalRoutes } = require('./clinical');
const { installDoctorAvailabilityRoutes } = require('./doctor-availability');
const { sendDueReminders } = require('./reminders');
const { Payments, installPaymentRoutes, installPaymentWebhook, SUBSCRIPTION_XAF } = require('./payments');
const { createProviders, mobileMoneySettings } = require('./mobile-money');
const { trialSubscription, grantTrialsToUnpaid } = require('./trial');
const { installCoverageRoutes } = require('./coverage');
const { installCallRoutes } = require('./calls');
const { installAccountRecovery } = require('./account-recovery');
const { installNotifyRoutes } = require('./notify');
const { installDoctorPhotoRoutes } = require('./doctor-photos');
const { installHubStats } = require('./hub-stats');
const { installGovernanceRoutes } = require('./governance');
const { installSpecimenRoutes } = require('./specimens');
const { installNurseWorkforceRoutes, recordApplication, nurseApplication } = require('./nurse-workforce');
const { installEarningsRoutes } = require('./earnings');
const { installOfflineKeyRoutes, rotateOfflineKey } = require('./offline-keys');
const { installDispatchRoutes } = require('./dispatch');
const { installPrescriptionRoutes } = require('./prescriptions');
const { installSupportRoutes } = require('./support');
const { createPayoutProvider } = require('./payouts');
const { passwordProblem } = require('./account-security');
const COUNTRY_DATA = require('../country-data.js');

const message = 'HFA SilverStrong: New activity on your account needs your attention. Sign in securely to review it. This is an automated notification. Do not reply.';
const plain = z.string().trim().min(1).max(200).regex(/^[^<>&"\u0000-\u001f]+$/);
// A real name: at least 2 characters including a letter (catches "1", ".." or a field left with a space).
const personName=plain.regex(/^[\p{L}\p{M}\p{N} .'-]+$/u).refine(value=>value.length>=2&&/\p{L}/u.test(value),'Enter the full name (at least 2 letters)');
const contactPhone=z.string().max(40).regex(/^[+0-9\s()-]*$/);
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/);
const validLoginPhone = value => /^\+[1-9]\d{7,14}$/.test(String(value || '').replace(/[\s()-]/g, ''));
const MAX_REGISTRATION_DOCUMENT=2*1024*1024;
const uploadedDocument=z.object({fileName:z.string().min(1).max(180).regex(/^[^<>\u0000-\u001f/\\]+$/),content:z.string().min(4).max(Math.ceil(MAX_REGISTRATION_DOCUMENT/3)*4).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict();
const registration = z.object({
  name: personName, email: z.string().email().max(254).transform(value => value.toLowerCase()).optional(),
  password: z.string().min(12).max(128).regex(/\S/), role: z.enum(['patient', 'doctor', 'nurse', 'labtech', 'pharmacist', 'ambulance']),
  subscriptionTier: z.enum(['essential', 'standard', 'premium']).optional(),
  countryCode: z.enum(COUNTRY_DATA.all().map(country => country.code)).default('CM'),
  phone: contactPhone.optional(), whatsappNumber: phone.optional(), whatsappNotificationsConsent: z.boolean().optional(),
  specialty: plain.optional(), hospital: plain.optional(), department: plain.optional(), consultationFee: z.number().min(5).max(20).optional(),
  // Professional identity and licence are submitted after account creation during profile completion.
  licenseNo: z.string().trim().max(60).regex(/^[A-Za-z0-9 ./-]*$/).optional(), qualifications: plain.optional(),
  idDocumentType: z.enum(['national_id','passport']).optional(), idDocument: uploadedDocument.optional(),
  preferredLanguage: z.enum(['en','fr']).optional(), healthProfile: healthProfile.optional(), vaccinationDocument: uploadedDocument.optional(),
  hospitalId: z.string().max(100).optional(), hospitalOther: plain.optional(),
  laboratory: plain.optional(), labRegion: z.enum(REGIONS).optional(), labTown: plain.optional(),
  // Nurses: nursing school, graduation year and a supervisor whom an administrator contacts (nurse-workforce.js).
  nurseApplication: nurseApplication.optional()
}).strict().superRefine((input, context) => {
  if (input.role === 'patient' && !input.subscriptionTier) context.addIssue({ code: 'custom', path: ['subscriptionTier'], message: 'Choose a paid monthly subscription plan' });
  if (input.role !== 'patient' && input.subscriptionTier) context.addIssue({ code: 'custom', path: ['subscriptionTier'], message: 'Only patients choose a subscription plan' });
  if (input.role !== 'nurse' && input.nurseApplication) context.addIssue({ code: 'custom', path: ['nurseApplication'], message: 'Only nurses give this information' });
  if (input.role !== 'patient' && (input.hospitalId || input.hospitalOther)) context.addIssue({ code: 'custom', path: ['hospitalId'], message: 'Only patients register under a hospital' });
  if (!input.email && !validLoginPhone(input.phone)) context.addIssue({ code: 'custom', path: ['phone'], message: 'Provide an email address or a phone number in international format' });
  if (input.role !== 'patient' && (input.healthProfile || input.vaccinationDocument)) context.addIssue({ code: 'custom', path: ['healthProfile'], message: 'Only patients have a health profile' });
  if (input.role === 'patient' && input.healthProfile && input.healthProfile.location.countryCode !== input.countryCode) context.addIssue({ code: 'custom', path: ['countryCode'], message: 'Account country must match the health profile country' });
});
// Pharmacy activation is gated on complete registration details and verified supporting documents.
const PHARMACY_FIELDS=['pharmacyName','pharmacyAddress','pharmacyLocation','pharmacyLicense','businessRegistration','minsanteAuthorization','ownerName','ownerIdType','ownerIdNumber'];
const PHARMACY_DOCUMENTS=['pharmacistLicense','businessLicense','minsanteAuthorization','ownerIdentity'];
const pharmacyRegistration=z.object({
  name: personName, email: z.string().email().max(254).transform(value => value.toLowerCase()).optional(),
  password: z.string().min(12).max(128).regex(/\S/), phone: contactPhone.optional(),
  pharmacyLicense:plain
}).strict().superRefine((input,context)=>{
  if (!input.email&&!validLoginPhone(input.phone)) context.addIssue({code:'custom',path:['phone'],message:'Provide an email or an international phone number'});
});
const resources = ['Account', 'Communications', 'Appointments', 'Medical Records', 'Lab Results', 'Care Notes', 'Care Coordination', 'Billing', 'Home Visits', 'Urgent Care'];
const activity = z.object({ eventId: z.string().min(8).max(100), patientId: z.string().min(1).max(100), resource: z.enum(resources) }).strict();
const patchSchema = z.object({
  name: personName.optional(), phone: contactPhone.optional(), status: z.enum(['active', 'suspended', 'pending_approval', 'rejected']).optional(),
  assignedDoctor: z.string().max(100).nullable().optional(), assignedNurse: z.string().max(100).nullable().optional(),
  consultationFee: z.number().min(5).max(20).optional(),
  pharmacyCredentialReview:z.boolean().optional(),
  idVerificationStatus:z.enum(['verified','rejected']).optional()
}).strict();
// Returns the decoded file, or an error message naming the field.
function decodeDocument(field,document) {
  const bytes=Buffer.from(document.content,'base64'),mime=fileMime(bytes);
  if (!bytes.length||bytes.length>MAX_REGISTRATION_DOCUMENT) return {error:`${field}: File must be between 1 byte and 2 MB`};
  if (!mime) return {error:`${field}: Only PDF, PNG, JPEG and WebP files are accepted`};
  return {bytes,mime,fileName:document.fileName};
}
const pharmacyComplete=user=>PHARMACY_FIELDS.every(field=>user[field])&&PHARMACY_DOCUMENTS.every(kind=>user.pharmacyDocuments?.[kind]?.id);

function cookieToken(request) {
  const cookie = (request.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('hfa_session='));
  return cookie ? cookie.slice('hfa_session='.length) : null;
}

async function bootstrap(config, store) {
  if (!config.adminEmail && !config.adminPassword) return;
  if (!config.adminEmail || config.adminPassword.trim().length < 16) throw new Error('Bootstrap administrator requires an email and a password of at least 16 characters');
  const existing = store.credentials(config.adminEmail);
  if (existing) {
    if (store.user(existing.id).role !== 'admin') throw new Error('Bootstrap identity is not an administrator');
    return;
  }
  store.createUser({ name: 'Platform Administrator', email: config.adminEmail, role: 'admin' }, await hashPassword(config.adminPassword), 'active');
}

function createApp(config, store, provider) {
  const trialDays = Number(config.patientTrialDays) || 0;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
  app.use(helmet());
  app.get('/api/healthz', (request, response) => response.json({ status: 'ok' }));
  app.get('/api/config', (request, response) => response.json({ backend: true, providerConfigured: config.ready, fileUploadsConfigured: filesConfigured(config), requireMfa: !!config.requireMfa, requireAdminMfa: !!config.requireAdminMfa, aiTriage: aiConfigured(config), paymentsAvailable: app.locals.payments?.available || false, subscriptionPaymentsAvailable: !!app.locals.payments?.xafAvailable, paymentProviders: (app.locals.payments?.providerList || []).map(provider => provider.id) }));
  app.get('/api/whatsapp/webhook', (request, response) => {
    if (!config.verifyToken || request.query['hub.mode'] !== 'subscribe' || request.query['hub.verify_token'] !== config.verifyToken || typeof request.query['hub.challenge'] !== 'string') return response.sendStatus(403);
    response.type('text/plain').send(request.query['hub.challenge']);
  });
  app.post('/api/whatsapp/webhook', express.raw({ type: 'application/json', limit: '1mb' }), (request, response) => {
    if (!Buffer.isBuffer(request.body) || !validSignature(request.body, request.headers['x-hub-signature-256'], config.appSecret)) return response.sendStatus(401);
    try { provider.webhook(JSON.parse(request.body.toString('utf8'))); response.sendStatus(200); }
    catch (error) { response.sendStatus(400); }
  });
  // Mobile money (MTN and Orange): amounts decided here, results only from the operator. Callbacks come before the origin guard.
  const payments = new Payments(config, store, { providers: createProviders(config.mobileMoney || mobileMoneySettings(), { origin: config.origin, clients: config.mobileMoneyClients || {} }) });
  app.locals.payments = payments;
  installPaymentWebhook(app, payments);
  // Live calls poll for connection messages and have their own per-person limit (backend/calls.js).
  app.use('/api', rateLimit({ windowMs: 60000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false, skip: request => /^\/v1\/calls\/[^/]+\/signals$/.test(request.path) }));
  const smallJson=express.json({ limit: '32kb' });
  const documentRoutes = ['/api/auth/register', '/api/auth/register/pharmacist', '/api/v1/account/id-document', '/api/v1/account/profile', '/api/v1/doctor-photo'];
  app.use((request, response, next) => documentRoutes.includes(request.path) || /^\/api\/v1\/clinical\/[^/]+\/[^/]+$/.test(request.path) || /^\/api\/v1\/users\/[^/]+\/health-profile$/.test(request.path) ? next() : smallJson(request, response, next));
  app.use('/api', (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (['POST', 'PATCH', 'DELETE'].includes(request.method) &&
      (request.headers['x-hfa-request'] !== '1' || (request.headers.origin && request.headers.origin !== config.origin))) return response.status(403).json({ error: 'Invalid request origin' });
    next();
  });

  const authenticated = (request, response, next) => {
    const details = store.sessionDetails(cookieToken(request));
    if (!details) return response.status(401).json({ error: 'Sign in required' });
    const user = details.user;
    const subscription = user.subscription;
    const mfaRoute = request.path.startsWith('/api/v1/account/mfa/');
    const paidSubscription = subscription?.status === 'active'
      && ['essential', 'standard', 'premium', 'basic'].includes(subscription.tier)
      && typeof subscription.renewalDate === 'string'
      && subscription.renewalDate >= new Date().toISOString().slice(0, 10);
    const completionRoute = request.method === 'GET' && request.path === '/api/session'
      || mfaRoute
      || request.method === 'PUT' && request.path === '/api/v1/account/profile'
      || request.method === 'PUT' && request.path === `/api/v1/users/${user.id}/health-profile` && user.role === 'patient'
      || request.method === 'POST' && request.path === '/api/v1/activity-log'
      // A guardian can always leave a family member's profile, whatever stage it is at.
      || request.method === 'POST' && request.path === '/api/v1/family/return' && !!details.guardian;
    const paymentRoute = request.method === 'GET' && (
      request.path === '/api/v1/payments/options'
      || request.path === '/api/v1/payments'
      || /^\/api\/v1\/payments\/[^/]+$/.test(request.path)
    ) || request.method === 'POST' && request.path === '/api/v1/payments';
    // Emergency help is never held back by payment, an unfinished profile or two-step enrolment (patients only).
    const emergencyRoute = user.role === 'patient' && request.path.startsWith('/api/v1/sos');
    // Help & support stays reachable for patients who have not paid (billing problems are a common reason to ask).
    const supportRoute = user.role === 'patient' && request.path.startsWith('/api/v1/support');
    // Government (CSU) and insurer cover never depends on an HFA plan.
    const coverageRoute = user.role === 'patient' && request.path.startsWith('/api/v1/coverage');
    if (user.status !== 'active' && !completionRoute) return response.status(403).json({ error: 'Complete your profile and required reviews before using the portal' });
    // New patients pay their subscription first and complete the profile afterwards.
    const firstSubscriptionPayment = user.role === 'patient' && !paidSubscription && paymentRoute;
    // Patients can see and change their plan and their health coverage while their profile is still being completed.
    const setupPayment = request.method === 'GET' || ['subscription', 'coverage_contribution'].includes(request.body?.purpose);
    const patientSetupRoute = user.role === 'patient' && (paymentRoute && setupPayment || coverageRoute);
    if (user.onboardingRequired && !completionRoute && !emergencyRoute && !firstSubscriptionPayment && !patientSetupRoute) return response.status(403).json({ error: 'Complete your profile and required reviews before using the portal' });
    if (user.role === 'patient' && !paidSubscription && !completionRoute && !paymentRoute && !emergencyRoute && !supportRoute && !coverageRoute) {
      return response.status(403).json({ error: 'Choose and pay for a patient subscription before using the portal', code: 'subscription_required' });
    }
    request.user = user;
    request.impersonator = details.impersonator; // set while a Super Admin is signed in as this account
    request.guardian = details.guardian; // set while a parent or carer manages a family member's care
    // A family member has no sign-in of their own: the guardian already passed two-step sign-in.
    // Health coverage (CSU and partner insurers) is open to patients before two-step sign-in is set up (owner's choice).
    if (config.requireMfa && !user.mfaEnabled && !details.impersonator && !details.guardian && !(request.method === 'GET' && request.path === '/api/session') && !mfaRoute && !emergencyRoute && !coverageRoute) {
      return response.status(403).json({ error: 'Set up two-step sign-in before using your account', code: 'mfa_required' });
    }
    next();
  };
  // Administrators need two-step sign-in before admin tools work (REQUIRE_ADMIN_MFA=false turns this off).
  const admin = (request, response, next) => {
    if (request.user.role !== 'admin') return response.status(403).json({ error: 'Administrator required' });
    if (config.requireAdminMfa && !request.user.mfaEnabled) return response.status(403).json({ error: 'Set up two-step sign-in to use admin tools', code: 'mfa_required' });
    next();
  };
  installFileRoutes(app,config,store,authenticated);
  installPharmacyRoutes(app,store,authenticated);
  installAvatarRoutes(app,config,store,authenticated);
  installFacilityRoutes(app,store,authenticated,admin);
  installOfflineKeyRoutes(app,store,authenticated,admin);
  installDispatchRoutes(app,config,store,authenticated,admin);
  installPrescriptionRoutes(app,store,authenticated);
  installSupportRoutes(app,store,authenticated,admin);
  installAdminAccessRoutes(app,config,store,authenticated,admin,{ cookieToken, withHealth });
  installPrivacyRoutes(app,config,store,authenticated,admin);
  installGovernanceRoutes(app,config,store,authenticated,admin);
  installSpecimenRoutes(app,config,store,authenticated,admin);
  const workforce = installNurseWorkforceRoutes(app,config,store,authenticated,admin);
  // Nurses' and doctors' earnings; withdrawals are paid only by the automatic payout provider (payouts.js).
  app.locals.earnings = installEarningsRoutes(app,config,store,authenticated,admin,{ provider: config.payoutProvider === undefined ? createPayoutProvider() : config.payoutProvider });
  installTriageRoutes(app,config,store,authenticated);
  installAiAssistRoutes(app,config,store,authenticated);
  installClinicalRoutes(app,config,store,authenticated);
  installDoctorAvailabilityRoutes(app,config,store,authenticated);
  installPaymentRoutes(app,config,store,authenticated,payments);
  installCallRoutes(app,config,store,authenticated);
  // Only failed attempts count, so switching between valid accounts is not blocked but guessing is.
  const authLimit = rateLimit({ windowMs: 15 * 60000, limit: 10, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false });
  const eventLimit = rateLimit({ windowMs: 60000, limit: 20, keyGenerator: request => request.user.id, standardHeaders: 'draft-8', legacyHeaders: false });
  const startSession = (response, user) => response.cookie('hfa_session', store.createSession(user.id), {
    httpOnly: true, sameSite: 'strict', secure: config.origin.startsWith('https://'), path: '/api', maxAge: SESSION_TTL
  });
  const sessionPayload = user => ({ user: withHealth(config, store, user, [user])[0], users: withHealth(config, store, user, store.visibleUsers(user)), notifications: store.notifications(user.id) });
  const mfaSetupPayload = user => {
    const account = store.user(user.id);
    const safeUser = Object.fromEntries(['id', 'role', 'name', 'email', 'phone', 'hfaId', 'status', 'onboardingRequired', 'mfaEnabled', 'mfaEnabledAt'].map(key => [key, account[key]]));
    return { user: safeUser, users: [safeUser], notifications: [], mfaSetupRequired: true };
  };
  const security = installAccountSecurity(app, config, store, authenticated, { authLimit, startSession, sessionPayload, cookieToken, mailer: createMailer(config) });
  installAccountRecovery(app, store, authenticated, admin, { authLimit, passwordProblem });
  installFamilyRoutes(app, config, store, authenticated, { cookieToken, sessionPayload });
  installCoverageRoutes(app, config, store, authenticated, admin, app.locals.payments);
  installNotifyRoutes(app, config, store, authenticated);
  installDoctorPhotoRoutes(app, config, store, authenticated, admin);
  installHubStats(app, store, authenticated, admin);
  // Replace one's own identity document (CNI or passport) after registration; an administrator then verifies it.
  app.post('/api/v1/account/id-document', authenticated, express.json({ limit: '4mb' }), (request, response) => {
    if (request.impersonator || request.user.role === 'admin') return response.status(403).json({ error: 'Only the account holder can upload their identity document' });
    if (!filesConfigured(config)) return response.status(503).json({ error: 'Encrypted document storage is not configured' });
    const input = z.object({ idDocumentType: z.enum(['national_id','passport']), idDocument: uploadedDocument }).strict().parse(request.body);
    const identity = decodeDocument('idDocument', input.idDocument);
    if (identity.error) return response.status(400).json({ error: identity.error });
    const idDocument = { id: randomUUID(), fileName: identity.fileName, mime: identity.mime, size: identity.bytes.length };
    store.db.exec('BEGIN IMMEDIATE');
    try {
      saveEncryptedFile(config, store, request.user.id, idDocument.id, { fileName: identity.fileName, category: 'registration:identity', notes: '', relatedApptId: '' }, identity.bytes, identity.mime);
      store.updateUser(request.user.id, { profile: { idDocumentType: input.idDocumentType, idDocument, idVerificationStatus: 'pending', idUploadedAt: new Date().toISOString() } });
      store.audit(request.user.id, 'ID_DOCUMENT_UPLOADED', { targetId: request.user.id, ip: request.ip });
      store.db.exec('COMMIT');
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
    response.status(201).json({ user: store.user(request.user.id) });
  });
  const profile = input => Object.fromEntries(['countryCode', 'specialty', 'hospital', 'department', 'consultationFee', 'licenseNo', 'qualifications', 'laboratory', 'labRegion', 'labTown', 'hospitalOther'].filter(key => input[key] !== undefined).map(key => [key, input[key]]));
  // A patient may only register under a hospital that is on the public list (has active clinicians).
  const listedHospital = id => id ? store.listedHospitals().find(hospital => hospital.id === id) : null;

  app.post('/api/auth/register', authLimit, express.json({ limit: '7mb' }), async (request, response) => {
    const input = registration.parse(request.body);
    // Lab technicians sign up from the Lab portal and wait for an administrator to approve them.
    if (input.role === 'labtech' && (!input.laboratory || !input.labRegion || !input.labTown)) return response.status(400).json({ error: 'laboratory: Enter the laboratory name, region and town' });
    if (input.role === 'ambulance') return response.status(403).json({ error: 'Administrator provisions ambulance crews' });
    if ((input.healthProfile || input.vaccinationDocument) && !filesConfigured(config)) return response.status(503).json({ error: 'Encrypted health record storage is not configured' });
    if (input.hospitalId && !listedHospital(input.hospitalId)) return response.status(400).json({ error: 'hospitalId: Choose a hospital from the list' });
    let vaccination = null;
    if (input.vaccinationDocument) {
      vaccination = decodeDocument('vaccinationDocument', input.vaccinationDocument);
      if (vaccination.error) return response.status(400).json({ error: vaccination.error });
    }
    let identity = null;
    if (input.idDocument) {
      if (!filesConfigured(config)) return response.status(503).json({ error: 'Encrypted document storage is not configured' });
      if (!input.idDocumentType) return response.status(400).json({ error: 'idDocumentType: Required with an identity document' });
      identity = decodeDocument('idDocument', input.idDocument);
      if (identity.error) return response.status(400).json({ error: identity.error });
    }
    const taken = () => (input.email && store.credentials(input.email)) ? 'Email already registered'
      : (validLoginPhone(input.phone) && store.credentialsByPhone(input.phone)) ? 'Phone number already registered' : null;
    if (taken()) return response.status(409).json({ error: taken() });
    const passwordHash = await hashPassword(input.password);
    const idDocument = identity && { id: randomUUID(), fileName: identity.fileName, mime: identity.mime, size: identity.bytes.length };
    const vaccinationDocument = vaccination && { id: randomUUID(), fileName: vaccination.fileName, mime: vaccination.mime, size: vaccination.bytes.length };
    const { healthProfile: health, vaccinationDocument: unusedDocument, hospitalId, nurseApplication: application, subscriptionTier, ...account } = input;
    account.facilityId = hospitalId || undefined;
    store.db.exec('BEGIN IMMEDIATE');
    let user;
    try {
      if (taken()) { const error = taken(); store.db.exec('ROLLBACK'); return response.status(409).json({ error }); }
      user = store.createUser({ ...account, profile: { ...profile(input), onboardingRequired: input.role !== 'labtech',
        ...(input.role === 'patient' ? { subscription: trialDays > 0 ? trialSubscription(subscriptionTier, trialDays) : { tier: subscriptionTier, status: 'pending_payment', amount: SUBSCRIPTION_XAF[subscriptionTier], currency: 'XAF', monthlyVisitsAllowed: subscriptionTier === 'premium' ? 1 : 0, paymentStatus: 'due' } } : {}),
        ...(input.preferredLanguage ? { preferredLanguage: input.preferredLanguage } : {}),
        ...(idDocument ? { idDocumentType: input.idDocumentType, idDocument, idVerificationStatus: 'pending' } : {}),
        ...(vaccinationDocument ? { vaccinationDocument } : {}), ...(health ? { registrationCompletedAt: new Date().toISOString() } : {}) } }, passwordHash, input.role === 'patient' ? 'active' : 'pending_approval');
      if (idDocument) saveEncryptedFile(config, store, user.id, idDocument.id, { fileName: idDocument.fileName, category: 'registration:identity', notes: '', relatedApptId: '' }, identity.bytes, identity.mime);
      if (vaccinationDocument) saveEncryptedFile(config, store, user.id, vaccinationDocument.id, { fileName: vaccinationDocument.fileName, category: 'Vaccination record', notes: 'Uploaded at registration', relatedApptId: '' }, vaccination.bytes, vaccination.mime);
      if (health) saveHealthRecord(config, store, user.id, recordWithConsentTimes(health));
      if (application) recordApplication(store, user.id, application);
      store.audit(user.id, 'ACCOUNT_REGISTERED', { targetId: user.id, details: { role: user.role, ...(input.role === 'patient' ? { plan: subscriptionTier, ...(trialDays > 0 ? { freeTrialDays: trialDays } : {}) } : {}) }, ip: request.ip });
      store.db.exec('COMMIT');
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
    startSession(response, user);
    const [own] = withHealth(config, store, user, [user]);
    response.status(201).json(config.requireMfa ? mfaSetupPayload(user) : { user: own, users: withHealth(config, store, user, store.visibleUsers(user)) });
  });
  // "Complete my profile": a signed-in patient saves or updates the 5-step health profile.
  const healthUpdate = z.object({
    countryCode: z.enum(COUNTRY_DATA.all().map(country => country.code)).optional(),
    preferredLanguage: z.enum(['en','fr']).optional(), healthProfile, vaccinationDocument: uploadedDocument.optional(),
    idDocumentType: z.enum(['national_id','passport']).optional(), idDocument: uploadedDocument.optional(),
    hospitalId: z.string().max(100).nullable().optional(), hospitalOther: plain.nullable().optional()
  }).strict();
  app.put('/api/v1/users/:id/health-profile', authenticated, express.json({ limit: '7mb' }), (request, response) => {
    if (request.params.id !== request.user.id || request.user.role !== 'patient') return response.status(403).json({ error: 'Only the patient can update this health profile' });
    if (!filesConfigured(config)) return response.status(503).json({ error: 'Encrypted health record storage is not configured' });
    const input = healthUpdate.parse(request.body);
    if (input.countryCode && input.healthProfile.location.countryCode !== input.countryCode) return response.status(400).json({ error: 'countryCode: Account country must match the health profile country' });
    if (!!input.idDocument !== !!input.idDocumentType) return response.status(400).json({ error: 'idDocumentType: Required with an identity document' });
    if (input.hospitalId && !listedHospital(input.hospitalId)) return response.status(400).json({ error: 'hospitalId: Choose a hospital from the list' });
    const vaccination = input.vaccinationDocument && decodeDocument('vaccinationDocument', input.vaccinationDocument);
    if (vaccination?.error) return response.status(400).json({ error: vaccination.error });
    const identity = input.idDocument && decodeDocument('idDocument', input.idDocument);
    if (identity?.error) return response.status(400).json({ error: identity.error });
    const patch = { ...(input.countryCode ? { countryCode: input.countryCode } : {}), ...(input.preferredLanguage ? { preferredLanguage: input.preferredLanguage } : {}), healthProfileUpdatedAt: new Date().toISOString() };
    const userId = request.user.id;
    store.db.exec('BEGIN IMMEDIATE');
    try {
      if (vaccination) {
        patch.vaccinationDocument = { id: randomUUID(), fileName: vaccination.fileName, mime: vaccination.mime, size: vaccination.bytes.length };
        saveEncryptedFile(config, store, userId, patch.vaccinationDocument.id, { fileName: vaccination.fileName, category: 'Vaccination record', notes: 'Uploaded with health profile', relatedApptId: '' }, vaccination.bytes, vaccination.mime);
      }
      if (identity) {
        patch.idDocumentType = input.idDocumentType; patch.idVerificationStatus = 'pending';
        patch.idDocument = { id: randomUUID(), fileName: identity.fileName, mime: identity.mime, size: identity.bytes.length };
        saveEncryptedFile(config, store, userId, patch.idDocument.id, { fileName: identity.fileName, category: 'registration:identity', notes: '', relatedApptId: '' }, identity.bytes, identity.mime);
      }
      saveHealthRecord(config, store, userId, recordWithConsentTimes(input.healthProfile));
      if (input.hospitalId !== undefined) store.setPatientFacility(userId, input.hospitalId || null);
      if (input.hospitalOther !== undefined) patch.hospitalOther = input.hospitalOther || null;
      store.updateUser(userId, { profile: { ...patch, onboardingRequired: false } });
      store.db.exec('COMMIT');
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
    const user = store.user(userId);
    response.json({ user: withHealth(config, store, user, [user])[0] });
  });
  const accountProfile = z.object({
    specialty:plain.optional(),hospital:plain.optional(),department:plain.optional(),consultationFee:z.number().min(5).max(20).optional(),licenseNo:z.string().trim().max(60).regex(/^[A-Za-z0-9 ./-]+$/).optional(),qualifications:plain.optional(),
    nurseApplication:nurseApplication.optional(),idDocumentType:z.enum(['national_id','passport']).optional(),idDocument:uploadedDocument.optional(),
    pharmacyName:plain.optional(),pharmacyAddress:plain.optional(),pharmacyLocation:plain.optional(),pharmacyLicense:plain.optional(),businessRegistration:plain.optional(),
    minsanteAuthorization:plain.optional(),ownerName:personName.optional(),ownerIdType:z.enum(['national_id','passport']).optional(),ownerIdNumber:plain.optional(),
    pharmacyRegion:z.enum(REGIONS).optional(),pharmacyTown:plain.optional(),
    documents:z.object(Object.fromEntries(PHARMACY_DOCUMENTS.map(kind=>[kind,uploadedDocument]))).strict().optional()
  }).strict();
  app.put('/api/v1/account/profile', authenticated, express.json({ limit: '12mb' }), (request, response) => {
    const user=request.user,input=accountProfile.parse(request.body);
    if (!user.onboardingRequired) return response.status(409).json({error:'Profile completion is already finished'});
    if (user.role==='doctor'&&(!input.specialty||!input.hospital||!input.consultationFee||!input.licenseNo||!input.qualifications||!input.idDocument||!input.idDocumentType)) return response.status(400).json({error:'Complete your specialty, workplace, licence, fee, qualifications and identity document'});
    if (user.role==='nurse'&&(!input.department||!input.hospital||!input.licenseNo||!input.qualifications||!input.nurseApplication||!input.idDocument||!input.idDocumentType)) return response.status(400).json({error:'Complete your workplace, licence, qualifications, education, supervisor and identity document'});
    if (user.role==='pharmacist'&&(!input.pharmacyName||!input.pharmacyAddress||!input.pharmacyLocation||!input.pharmacyLicense||!input.businessRegistration||!input.minsanteAuthorization||!input.ownerName||!input.ownerIdType||!input.ownerIdNumber||!input.pharmacyRegion||!input.pharmacyTown||!input.documents||PHARMACY_DOCUMENTS.some(kind=>!input.documents[kind]))) return response.status(400).json({error:'Complete all pharmacy registration details and supporting documents'});
    if (user.role==='pharmacist'&&user.pharmacyLicense&&input.pharmacyLicense!==user.pharmacyLicense) return response.status(400).json({error:'The pharmacy licence must match the number entered at signup'});
    if (!['doctor','nurse','pharmacist'].includes(user.role)) return response.status(403).json({error:'This role has no professional profile form'});
    if (!filesConfigured(config)) return response.status(503).json({error:'Encrypted document storage is not configured'});
    const identity=input.idDocument&&decodeDocument('idDocument',input.idDocument);
    if (identity?.error) return response.status(400).json({error:identity.error});
    const pharmacyDocs={};
    if (user.role==='pharmacist') for (const kind of PHARMACY_DOCUMENTS) {
      pharmacyDocs[kind]=decodeDocument(`documents.${kind}`,input.documents[kind]);
      if (pharmacyDocs[kind].error) return response.status(400).json({error:pharmacyDocs[kind].error});
    }
    if (user.role==='nurse'&&!input.nurseApplication) return response.status(400).json({error:'Nurse education and supervisor details are required'});
    const patch=Object.fromEntries(['specialty','hospital','department','consultationFee','licenseNo','qualifications','pharmacyName','pharmacyAddress','pharmacyLocation','pharmacyLicense','businessRegistration','minsanteAuthorization','ownerName','ownerIdType','ownerIdNumber','pharmacyRegion','pharmacyTown'].filter(key=>input[key]!==undefined).map(key=>[key,input[key]]));
    const storedDocs={};
    if (identity) patch.idDocument={id:randomUUID(),fileName:identity.fileName,mime:identity.mime,size:identity.bytes.length};
    if (user.role==='pharmacist') patch.pharmacyDocuments=Object.fromEntries(PHARMACY_DOCUMENTS.map(kind=>{
      const doc=pharmacyDocs[kind],stored={id:randomUUID(),fileName:doc.fileName,mime:doc.mime,size:doc.bytes.length};storedDocs[kind]={...stored,bytes:doc.bytes};return [kind,stored];
    }));
    store.db.exec('BEGIN IMMEDIATE');
    try {
      if (identity) saveEncryptedFile(config,store,user.id,patch.idDocument.id,{fileName:identity.fileName,category:'registration:identity',notes:'',relatedApptId:''},identity.bytes,identity.mime);
      for (const [kind,doc] of Object.entries(storedDocs)) saveEncryptedFile(config,store,user.id,doc.id,{fileName:doc.fileName,category:'pharmacy_registration:'+kind,notes:'',relatedApptId:''},doc.bytes,doc.mime);
      if (user.role==='nurse') recordApplication(store,user.id,input.nurseApplication);
      store.updateUser(user.id,{profile:{...patch,onboardingRequired:false,...(identity?{idDocumentType:input.idDocumentType,idVerificationStatus:'pending'}:{}),...(user.role==='nurse'?{nurseApplication:input.nurseApplication}: {})}});
      if (user.role==='pharmacist') store.assignNumber(user.id);
      store.audit(user.id,'PROFILE_COMPLETED',{targetId:user.id,details:{role:user.role,documents:user.role==='pharmacist'?PHARMACY_DOCUMENTS.length:1},ip:request.ip});
      store.db.exec('COMMIT');
    } catch(error) {store.db.exec('ROLLBACK');throw error;}
    const updated=store.user(user.id);
    response.json({user:withHealth(config,store,updated,[updated])[0],users:withHealth(config,store,updated,store.visibleUsers(updated)),notifications:store.notifications(updated.id)});
  });
  app.post('/api/auth/register/pharmacist', authLimit, express.json({ limit: '12mb' }), async (request, response) => {
    const input = pharmacyRegistration.parse(request.body);
    if ((input.email && store.credentials(input.email)) || (validLoginPhone(input.phone) && store.credentialsByPhone(input.phone))) return response.status(409).json({ error: 'Email or phone number already registered' });
    const passwordHash = await hashPassword(input.password);
    store.db.exec('BEGIN IMMEDIATE');
    try {
      if ((input.email && store.credentials(input.email)) || (validLoginPhone(input.phone) && store.credentialsByPhone(input.phone))) { store.db.exec('ROLLBACK'); return response.status(409).json({ error: 'Email or phone number already registered' }); }
      const user = store.createUser({ ...input, role: 'pharmacist', deferNumbering:true, profile: { pharmacyLicense: input.pharmacyLicense, onboardingRequired: true } }, passwordHash, 'pending_approval');
      store.audit(user.id, 'ACCOUNT_REGISTERED', { targetId: user.id, details: { role: 'pharmacist' }, ip: request.ip });
      store.db.exec('COMMIT');
      startSession(response, user);
      response.status(201).json(config.requireMfa ? mfaSetupPayload(user) : sessionPayload(user));
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
  });
  app.post('/api/auth/login', authLimit, async (request, response) => {
    // "email" carries either an email address or a primary phone number (patients without email).
    const input = z.object({ email: z.string().trim().min(3).max(254), password: z.string().min(1).max(128) }).strict().parse(request.body);
    const credentials = input.email.includes('@') ? store.credentials(input.email) : store.credentialsByPhone(input.email);
    const valid=await verifyPassword(input.password,credentials?.password_hash||`00000000000000000000000000000000:${'0'.repeat(128)}`);
    if (!credentials || !valid) {
      // A wrong password for a real account goes into that account's history (unknown identifiers are not stored).
      if (credentials) store.audit(credentials.id, 'SIGN_IN_FAILED', { targetId: credentials.id, details: { reason: 'wrong_password' }, ip: request.ip });
      return response.status(401).json({ error: 'Invalid email or password' });
    }
    const user = store.user(credentials.id);
    if (!['active', 'pending_approval'].includes(user.status)) {
      store.audit(user.id, 'SIGN_IN_FAILED', { targetId: user.id, details: { reason: `account_${user.status}` }, ip: request.ip });
      return response.status(403).json({ error: 'Account is not active; administrator review may be required' });
    }
    // Two-step sign-in: no session until the code (by email, or from the authenticator app) is checked (POST /api/auth/mfa).
    const challenge = security.challengeFor(user);
    if (challenge) {
      const method = security.methodFor(user);
      // Accounts that use email get their code straight away; if it cannot be sent, the screen says so and offers to resend.
      const sent = method === 'email' ? await security.sendFirstCode(challenge, user, request.ip) : null;
      return response.json({ mfaRequired: true, challenge, method, emailCode: security.emailBackupFor(user),
        ...(sent ? (sent.status ? { sendError: sent.error } : { codeSentTo: sent.sentTo }) : {}) });
    }
    store.audit(user.id, 'SIGNED_IN', { targetId: user.id, details: { method: 'password' }, ip: request.ip });
    startSession(response, user);
    response.json(config.requireMfa ? mfaSetupPayload(user) : sessionPayload(user));
  });
  app.post('/api/auth/logout', (request, response) => {
    const signedIn = store.sessionDetails(cookieToken(request));
    if (signedIn) store.audit(signedIn.impersonator?.id || signedIn.guardian?.id || signedIn.user.id, 'SIGNED_OUT', { targetId: signedIn.user.id, ip: request.ip });
    store.logout(cookieToken(request));
    // Signing out while signed in as someone else (an administrator's "sign in as", or a guardian managing a
    // family member) also ends the waiting own session.
    for (const name of [RETURN_COOKIE, FAMILY_RETURN_COOKIE]) {
      const waiting = (request.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='));
      if (waiting) store.logout(waiting.slice(name.length + 1));
      response.clearCookie(name, { path: '/api' });
    }
    response.clearCookie('hfa_session', { path: '/api' }).sendStatus(204);
  });
  // Lets a visitor's browser ask whether it is signed in without an error response (no session details).
  app.get('/api/session/status', (request, response) => response.json({ signedIn: !!store.sessionDetails(cookieToken(request)) }));
  app.get('/api/session', authenticated, (request, response) => response.json(config.requireMfa && !request.user.mfaEnabled && !request.impersonator && !request.guardian
    ? mfaSetupPayload(request.user)
    : { ...sessionPayload(request.user), ...(request.impersonator ? { impersonatedBy: { id: request.impersonator.id, name: request.impersonator.name } } : {}),
      ...(request.guardian ? { actingGuardian: { id: request.guardian.id, name: request.guardian.name } } : {}) }));
  app.get('/api/notifications', authenticated, (request, response) => response.json({ notifications: store.notifications(request.user.id) }));
  app.post('/api/activities', authenticated, eventLimit, (request, response) => {
    const input = activity.parse(request.body);
    if (!store.canNotify(request.user, store.user(input.patientId))) return response.status(403).json({ error: 'You cannot create activity for this patient' });
    try { response.status(202).json(store.activity(request.user, input, config.ready, message)); }
    catch (error) { response.status(409).json({ error: 'Activity idempotency conflict' }); }
  });
  // Actions taken in the app (booking, messaging, uploads, calls…) are kept in the permanent activity log so
  // administrators can follow each account. Entries are marked as reported by the app; the server's own
  // records (sign-in, payments, profile completion…) are written where they happen.
  const appActivityLimit = rateLimit({ windowMs: 60000, limit: 60, keyGenerator: request => request.user.id, standardHeaders: 'draft-8', legacyHeaders: false });
  app.post('/api/v1/activity-log', authenticated, appActivityLimit, (request, response) => {
    const input = z.object({
      action: z.string().regex(/^[A-Z][A-Z_]{1,59}$/), resource: z.string().trim().max(200).default(''),
      outcome: z.enum(['success', 'failed']).default('success'),
      details: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).optional()
    }).strict().parse(request.body);
    if (input.details && Object.keys(input.details).length > 10) return response.status(400).json({ error: 'details: Too many fields' });
    const actorId = request.impersonator?.id || request.user.id;
    store.audit(actorId, input.action, { targetId: request.user.id, ip: request.ip, details: {
      ...(input.details || {}), ...(input.resource ? { resource: input.resource } : {}), ...(input.outcome === 'failed' ? { outcome: 'failed' } : {}),
      ...(request.impersonator ? { actingAs: request.user.id } : {}), source: 'app'
    } });
    response.sendStatus(204);
  });
  app.get('/api/deliveries/:id', authenticated, (request, response) => {
    const job = store.db.prepare('SELECT deliveries.*,activities.actor_id FROM deliveries JOIN activities ON activities.id=deliveries.activity_id WHERE deliveries.id=?').get(request.params.id);
    if (!job || (request.user.role !== 'admin' && job.patient_id !== request.user.id && job.actor_id !== request.user.id)) return response.sendStatus(404);
    response.json({ id: job.id, status: job.status, errorCode: job.error_code });
  });
  app.get('/api/whatsapp/status', authenticated, (request, response) => response.json({
    configured: config.ready, number: request.user.whatsappNumber, consent: request.user.whatsappNotificationsConsent, verifiedAt: request.user.whatsappVerifiedAt
  }));
  app.post('/api/whatsapp/preferences', authenticated, (request, response) => {
    if (request.user.role !== 'patient') return response.sendStatus(403);
    const input = z.object({ number: phone, consent: z.boolean() }).strict().parse(request.body);
    store.db.prepare('UPDATE users SET whatsapp_number=?,whatsapp_consent=?,whatsapp_consent_at=?,whatsapp_verified_at=CASE WHEN whatsapp_number=? THEN whatsapp_verified_at ELSE NULL END WHERE id=?')
      .run(input.number, input.consent ? 1 : 0,new Date().toISOString(), input.number, request.user.id);
    if (!input.consent) store.db.prepare("UPDATE deliveries SET status='blocked_consent' WHERE patient_id=? AND status IN ('queued','retry','blocked_configuration')").run(request.user.id);
    if (input.number!==request.user.whatsappNumber||input.consent!==request.user.whatsappNotificationsConsent) store.activity(request.user,{eventId:require('node:crypto').randomUUID(),patientId:request.user.id,resource:'Account'},config.ready,message);
    response.json({ user: store.user(request.user.id) });
  });
  app.post('/api/whatsapp/verification', authenticated, authLimit, (request, response) => {
    if (request.user.role !== 'patient') return response.sendStatus(403);
    if (!config.ready) return response.status(503).json({ error: 'WhatsApp provider credentials are not configured' });
    if (!request.user.whatsappNotificationsConsent) return response.status(409).json({ error: 'Opt in to WhatsApp notifications before verification' });
    response.json(provider.verification(request.user));
  });
  app.post('/api/admin/users', authenticated, admin, async (request, response) => {
    const input = registration.parse(request.body);
    if ((input.email && store.credentials(input.email)) || (!input.email && store.credentialsByPhone(input.phone))) return response.status(409).json({ error: 'Email or phone already registered' });
    const { nurseApplication: application, ...account } = input;
    // A nurse added by an administrator is validated like any other nurse before working.
    const user = store.createUser({ ...account, profile: profile(input) }, await hashPassword(input.password), input.role === 'nurse' ? 'pending_approval' : 'active');
    if (application) recordApplication(store, user.id, application);
    response.status(201).json({ user });
  });
  app.patch('/api/admin/users/:id', authenticated, admin, (request, response) => {
    const user = store.user(request.params.id);
    if (!user || user.role === 'admin') return response.status(403).json({ error: 'This account cannot be changed through this endpoint' });
    const patch = patchSchema.parse(request.body);
    if (user.role==='pharmacist' && patch.status==='active' && patch.pharmacyCredentialReview!==true) return response.status(409).json({error:'Confirm original pharmacy credentials were reviewed before activation'});
    if (user.role==='pharmacist' && patch.status==='active' && !pharmacyComplete(user)) return response.status(409).json({error:'Pharmacy credentials or registration documents are incomplete'});
    if (['doctor','nurse','pharmacist'].includes(user.role) && patch.status==='active' && user.onboardingRequired) return response.status(409).json({error:'The professional must complete their profile before activation'});
    if (workforce.activationBlocked(user, patch)) return response.status(409).json({error:'Validate this nurse through the nurse verification checklist'});
    for (const [key, role] of [['assignedDoctor', 'doctor'], ['assignedNurse', 'nurse']]) {
      if (patch[key] && (store.user(patch[key])?.role !== role || store.user(patch[key]).status !== 'active')) return response.status(400).json({ error: 'Invalid provider assignment' });
    }
    const updated = store.updateUser(user.id, { ...patch, profile: {...(patch.consultationFee === undefined ? {} : { consultationFee: patch.consultationFee }),...(user.role==='pharmacist'&&patch.status==='active'?{pharmacyValidatedBy:request.user.id,pharmacyValidatedAt:new Date().toISOString()}: {}),...(patch.idVerificationStatus?{idVerificationStatus:patch.idVerificationStatus,idVerifiedBy:request.user.id,idVerifiedAt:new Date().toISOString()}:{})} });
    if (JSON.stringify(updated) !== JSON.stringify(user)) store.audit(request.user.id, 'ACCOUNT_UPDATED_BY_ADMIN', { targetId: user.id, details: { fields: Object.keys(patch) }, ip: request.ip });
    if (user.role === 'patient' && JSON.stringify(updated) !== JSON.stringify(user)) store.activity(request.user, { eventId: require('node:crypto').randomUUID(), patientId: user.id, resource: 'Account' }, config.ready, message);
    response.json({ user: updated });
  });
  app.get('/api/admin/users/:id/documents/:kind', authenticated, admin, (request, response) => {
    const user = store.user(request.params.id), kind = request.params.kind;
    const document = kind === 'identity' ? user?.idDocument : user?.role === 'pharmacist' && PHARMACY_DOCUMENTS.includes(kind) ? user.pharmacyDocuments?.[kind] : null;
    const row = document && filesConfigured(config) && store.db.prepare('SELECT * FROM uploaded_files WHERE owner_id=? AND upload_id=?').get(user.id, document.id);
    if (!row) return response.sendStatus(404);
    const file = decodeFile(config, row);
    store.audit(request.user.id, 'DOCUMENT_VIEWED', { targetId: user.id, details: { kind }, ip: request.ip });
    response.set('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(file.metadata.fileName)}`);
    response.type(row.mime).send(Buffer.from(file.content, 'base64'));
  });
  app.delete('/api/admin/users/:id', authenticated, admin, (request, response) => {
    const user = store.user(request.params.id);
    if (!user || user.role === 'admin') return response.sendStatus(403);
    store.updateUser(user.id, { status: 'deleted' });
    store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    rotateOfflineKey(store, user.id, { revoked: true });
    store.audit(request.user.id, 'ACCOUNT_DELETED', { targetId: user.id, details: { role: user.role }, ip: request.ip });
    response.sendStatus(204);
  });
  app.use((request, response) => response.sendStatus(404));
  app.use((error, request, response, next) => {
    if (error instanceof z.ZodError) return response.status(400).json({ error: error.issues.map(issue => `${issue.path.join('.') || 'Request'}: ${issue.message}`).join('; ') });
    if (error.type === 'entity.too.large' || error instanceof SyntaxError) return response.status(400).json({ error: 'Invalid request body' });
    response.status(500).json({ error: 'Backend request failed' });
  });
  return app;
}

async function start() {
  const config = configuration(), store = new Store(config.database);
  await bootstrap(config, store);
  const retired = retireDemoAccounts(store);
  if (retired) console.log(`Retired ${retired} demo account(s) left by an earlier version`);
  const trials = grantTrialsToUnpaid(store, config.patientTrialDays);
  if (trials) console.log(`Started the free trial for ${trials} patient(s) who registered earlier and had not paid`);
  const provider = new MetaProvider(config, store);
  // SLY Triage answers people who write to the HFA WhatsApp number (free replies; no separate bot service).
  const whatsappTriage = new WhatsAppTriage(config, store);
  provider.onText = (phone, text) => whatsappTriage.handle(phone, text);
  setInterval(() => whatsappTriage.sweep(), 10 * 60000).unref();
  const app = createApp(config, store, provider);
  const paymentWorker = setInterval(() => app.locals.payments.pollDue().catch(() => console.error('Payment status check failed')), 5000);
  paymentWorker.unref();
  setInterval(() => app.locals.earnings.processQueue().catch(() => console.error('Payout queue failed')), 60000).unref();
  // Appointment reminders 24 h and 1 h before each visit (in-app, plus email when SMTP is set).
  const reminderMailer = createMailer(config);
  setInterval(() => sendDueReminders(config, store, reminderMailer).catch(() => console.error('Appointment reminders failed')), 5 * 60000).unref();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`HFA backend listening on port ${config.port}; WhatsApp delivery ${config.ready ? 'configured' : 'disabled'}`);
  });
  const worker = setInterval(() => provider.deliverNext().catch(() => console.error('WhatsApp worker failed')), 1000);
  worker.unref();
  const shutdown = () => { clearInterval(worker); server.close(() => { store.close(); process.exit(0); }); };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}

if (require.main === module) start().catch(() => { console.error('Backend startup failed; check configuration and database permissions'); process.exitCode = 1; });
module.exports = { createApp, bootstrap };