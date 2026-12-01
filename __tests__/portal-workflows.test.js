// Work that moves between portals: lab results reach the doctor who ordered the test, the pharmacy and the
// laboratory see their waiting work first, everyone on an appointment or home visit is told, and the bell works.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const tools = fs.readFileSync(path.join(root, 'care-tools-ui.js'), 'utf8');
const nurses = fs.readFileSync(path.join(root, 'nurse-workforce.js'), 'utf8');
const body = name => { const start = page.indexOf(`function ${name}(`), end = page.slice(start).search(/\r?\n\}\r?\n/); return page.slice(start, start + end + 3); };

describe('portal workflows', () => {
  test('a lab result for an order goes to the doctor who ordered it, generalists included', () => {
    const upload = body('showLabUpload');
    expect(upload).not.toContain('isGeneralistDoctor');
    expect(upload).toContain("fixed('lr-specialist',order.doctorId");
    expect(upload).toContain("fixed('lr-patient',order.patientId");
    // Patients the laboratory cannot list come from its own orders (names stamped by the server).
    expect(upload).toContain("(DB.labOrders||[]).filter(o=>o.labTechId===CU.id");
    expect(body('saveLabResult')).toContain('orderId:order.id');
    expect(tools).toContain('showLabUpload(order);');
    expect(page).toContain("G(result.patientId)||(result.patientName?{name:result.patientName}:null)");
  });

  test('pharmacy and laboratory dashboards open on their waiting work, and the queue is first in the menu', () => {
    expect(tools).toContain("addNav('pharmacist', { id: 'e-prescriptions', l: () => t('ct_ph_nav'), i: 'file' }, true);");
    expect(tools).toContain("addNav('labtech', { id: 'lab-orders', l: () => t('ct_lab_nav'), i: 'pulse' }, true);");
    expect(tools).toContain("['renderPharmacy', 'renderLabDash'].forEach");
    expect(tools).toMatch(/ct_open_queue: 'Open the list'/);
    expect(tools).toMatch(/ct_open_queue: 'Ouvrir la liste'/);
  });

  test('everyone on an appointment hears about a booking, cancellation or new time', () => {
    expect(body('notifyAppointmentTeam')).toContain('[appointment.doctorId,appointment.nurseId].filter(id=>id&&id!==CU?.id)');
    for (const name of ['saveBooking', 'doCancelApt']) expect(body(name)).toContain('notifyAppointmentTeam(');
    expect(page).toContain('    notifyAppointmentTeam(appointment);');
  });

  test('a home visit alerts the nurse and the doctor in charge, and the list shows it once saved', () => {
    const confirm = body('confirmHomeVisitBooking');
    expect(confirm).toContain("[nurse.id,doctorId].forEach(id=>notifyUser(id,");
    expect(confirm).toContain("await savedOnServer('homeVisits',visitId);");
    expect(confirm).not.toContain('renderSubscriptions');
    expect(nurses).toContain(`onclick="scheduleHomeVisit()"`);
  });

  test('messages: the receiver is told, doctors can reach laboratories, and past conversations stay listed', () => {
    expect(body('prepareDoctorReplyAlert')).toContain("notifyUser(message.to,t('patient_activity_no_reply'),'Communications'");
    expect(body('roleContacts')).toContain("u.role==='labtech'");
    expect(body('myContacts')).toContain('talked.has(u.id)');
  });

  test('the bell is a button that opens the notifications and only shows a dot for something new', () => {
    expect(page).toContain(`<button type="button" class="ib" id="bell-btn" onclick="showNotifications()"`);
    expect(page).not.toContain('<div class="nd"></div></div>`;');
    expect(body('paintBell')).toContain('newest>bellSeenAt()');
    expect(body('notificationText')).toContain('nouvelle activité dans');
  });

  test('lab technicians are reviewed with the other professionals', () => {
    expect(body('renderApprovals')).toContain("['doctor','nurse','pharmacist','labtech']");
    expect(page).toContain(`<div class="pc2" onclick="showPortalChoice('labtech')">`);
  });
});
