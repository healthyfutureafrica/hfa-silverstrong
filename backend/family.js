// Family accounts: a patient (the guardian) adds up to 4 family members (children, an elderly parent…) who have
// no phone or password of their own, and manages their care from the guardian's account.
//
// - A family member is a patient account with profile.guardianId; it cannot sign in by itself.
// - "Manage care" starts a session for the family member that names the guardian (sessions.guardian_id); the
//   guardian's own session waits in a separate cookie and comes back with "Return to my account".
// - Family members are covered by the guardian's paid plan (store.user), and every switch is audited.
const { randomUUID, randomBytes } = require('node:crypto');
const { z } = require('zod');
const { SESSION_TTL } = require('./store');

const RETURN_COOKIE = 'hfa_family_return';
const MAX_MEMBERS = 4;
const SESSION_HOURS = 12;
const RELATIONSHIPS = ['child', 'parent', 'spouse', 'sibling', 'grandparent', 'other'];
const DEPENDANT_EMAIL_DOMAIN = '@family.hfa.invalid';

const plain = (max, min = 1) => z.string().trim().min(min).max(max).regex(/^[^<>"`]*$/, 'remove < > " and ` characters');
const memberInput = z.object({
  name: plain(120, 2).regex(/^[\p{L}\p{M}\p{N} .'-]+$/u, 'letters only').refine(value => /\p{L}/u.test(value), 'Enter the full name'),
  relationship: z.enum(RELATIONSHIPS),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !Number.isNaN(Date.parse(value)) && value <= new Date().toISOString().slice(0, 10) && value >= '1900-01-01', 'Enter a real date of birth'),
  gender: z.enum(['female', 'male', 'other']).optional()
}).strict();

function readCookie(request, name) {
  const cookie = (request.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='));
  return cookie ? cookie.slice(name.length + 1) : null;
}

function installFamilyRoutes(app, config, store, authenticated, { cookieToken, sessionPayload }) {
  const secure = config.origin.startsWith('https://');
  const cookieOptions = maxAge => ({ httpOnly: true, sameSite: 'strict', secure, path: '/api', maxAge });
  const ok = (data, message = 'OK') => ({ success: true, data, message, timestamp: new Date().toISOString() });
  const members = guardianId => store.db.prepare("SELECT id FROM users WHERE role='patient' AND status!='deleted' AND json_extract(profile,'$.guardianId')=? ORDER BY created_at").all(guardianId).map(row => store.user(row.id));
  const view = member => ({ id: member.id, name: member.name, relationship: member.relationship, dateOfBirth: member.dateOfBirth, gender: member.gender || null, hfaId: member.hfaId, onboardingRequired: !!member.onboardingRequired, createdAt: member.createdAt });
  // Only a patient's own session (not a family member's, not an administrator acting as someone) manages a family.
  const guardianOnly = (request, response, next) => {
    if (request.impersonator) return response.status(403).json({ error: 'Family members are managed from the patient’s own account' });
    if (request.guardian) return response.status(403).json({ error: 'Return to your own account to manage your family' });
    if (request.user.role !== 'patient' || request.user.guardianId) return response.status(403).json({ error: 'Only a patient account can add family members' });
    next();
  };

  app.get('/api/v1/family', authenticated, guardianOnly, (request, response) => response.json(ok({ members: members(request.user.id).map(view), max: MAX_MEMBERS })));

  app.post('/api/v1/family', authenticated, guardianOnly, async (request, response) => {
    const input = memberInput.parse(request.body);
    const guardian = request.user;
    if (members(guardian.id).length >= MAX_MEMBERS) return response.status(409).json({ error: `A family can have up to ${MAX_MEMBERS} members` });
    // No password or email of its own: the member is reached only through the guardian.
    const member = store.createUser({
      name: input.name, role: 'patient', email: `member-${randomUUID()}${DEPENDANT_EMAIL_DOMAIN}`, phone: '',
      facilityId: guardian.facilityId || undefined,
      profile: { guardianId: guardian.id, relationship: input.relationship, dateOfBirth: input.dateOfBirth, ...(input.gender ? { gender: input.gender } : {}),
        preferredLanguage: guardian.preferredLanguage || undefined, onboardingRequired: true }
    }, `unusable:${randomBytes(32).toString('hex')}`, 'active');
    if (guardian.assignedDoctor || guardian.assignedNurse) store.db.prepare('UPDATE users SET assigned_doctor=?, assigned_nurse=? WHERE id=?').run(guardian.assignedDoctor || null, guardian.assignedNurse || null, member.id);
    store.audit(guardian.id, 'FAMILY_MEMBER_ADDED', { targetId: member.id, details: { relationship: input.relationship }, ip: request.ip });
    response.status(201).json(ok({ member: view(store.user(member.id)) }, 'Family member added'));
  });

  app.patch('/api/v1/family/:id', authenticated, guardianOnly, (request, response) => {
    const member = store.user(request.params.id);
    if (!member || member.guardianId !== request.user.id || member.status === 'deleted') return response.status(404).json({ error: 'Family member not found' });
    const input = memberInput.partial().parse(request.body);
    if (input.name) store.db.prepare('UPDATE users SET name=? WHERE id=?').run(input.name, member.id);
    const { name, ...profile } = input;
    if (Object.keys(profile).length) store.updateUser(member.id, { profile });
    store.audit(request.user.id, 'FAMILY_MEMBER_UPDATED', { targetId: member.id, details: { fields: Object.keys(input) }, ip: request.ip });
    response.json(ok({ member: view(store.user(member.id)) }));
  });

  // Removing a family member closes their account; their health records are kept as the law requires.
  app.delete('/api/v1/family/:id', authenticated, guardianOnly, (request, response) => {
    const member = store.user(request.params.id);
    if (!member || member.guardianId !== request.user.id || member.status === 'deleted') return response.status(404).json({ error: 'Family member not found' });
    store.db.prepare("UPDATE users SET status='deleted' WHERE id=?").run(member.id);
    store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(member.id);
    store.audit(request.user.id, 'FAMILY_MEMBER_REMOVED', { targetId: member.id, ip: request.ip });
    response.sendStatus(204);
  });

  app.post('/api/v1/family/:id/switch', authenticated, guardianOnly, (request, response) => {
    const member = store.user(request.params.id);
    if (!member || member.guardianId !== request.user.id || member.status !== 'active') return response.status(404).json({ error: 'Family member not found' });
    const ttl = SESSION_HOURS * 3600000;
    const token = store.createSession(member.id, { guardianId: request.user.id, ttl });
    store.audit(request.user.id, 'FAMILY_CARE_START', { targetId: member.id, ip: request.ip });
    response.cookie(RETURN_COOKIE, cookieToken(request), cookieOptions(ttl));
    response.cookie('hfa_session', token, cookieOptions(ttl));
    response.json({ ...sessionPayload(member), actingGuardian: { id: request.user.id, name: request.user.name } });
  });

  app.post('/api/v1/family/return', authenticated, (request, response) => {
    if (!request.guardian) return response.status(409).json({ error: 'You are already in your own account' });
    const returning = readCookie(request, RETURN_COOKIE);
    const own = returning && store.sessionDetails(returning);
    store.logout(cookieToken(request));
    response.clearCookie(RETURN_COOKIE, { path: '/api' });
    if (!own || own.user.id !== request.guardian.id || own.guardian || own.impersonator) {
      response.clearCookie('hfa_session', { path: '/api' });
      return response.status(401).json({ error: 'Sign in again' });
    }
    store.audit(request.guardian.id, 'FAMILY_CARE_STOP', { targetId: request.user.id, ip: request.ip });
    response.cookie('hfa_session', returning, cookieOptions(SESSION_TTL));
    response.json(sessionPayload(own.user));
  });
}

module.exports = { installFamilyRoutes, RETURN_COOKIE: RETURN_COOKIE, MAX_MEMBERS, DEPENDANT_EMAIL_DOMAIN };
