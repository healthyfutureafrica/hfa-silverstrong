const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'specimens-ui.js'), 'utf8');

describe('specimen register and public-health specimen requests', () => {
  test('the screens load after the lab tools and ship everywhere the site ships', () => {
    const order = ['care-tools-ui.js', 'specimens-ui.js'].map(file => page.indexOf(`<script src="${file}"></script>`));
    expect(order.every(index => index > 0)).toBe(true);
    expect(order[0]).toBeLessThan(order[1]);
    for (const file of ['service-worker.js', 'Dockerfile', path.join('scripts', 'build-static.js')]) expect(fs.readFileSync(path.join(root, file), 'utf8')).toContain('specimens-ui.js');
    expect(page).toContain("if (typeof HFASpecimens!=='undefined' && HFASpecimens.handles(page, r)) return HFASpecimens.renderPage(page, pc);");
  });

  test('each portal gets its page, in English and French', () => {
    expect(ui).toContain("addNav('labtech', { id: 'specimens'");
    expect(ui).toContain("addNav('admin', { id: 'lab-public-health'");
    expect(ui).toContain("addNav('patient', { id: 'my-samples'");
    const keys = source => [...source.matchAll(/\b(sp_[a-z_]+|pc_act_[A-Z_]+):/g)].map(match => match[1]);
    const [en, frBlock] = ui.split('Object.assign(T.fr');
    expect(new Set(keys(frBlock.split('const LABELS')[0]))).toEqual(new Set(keys(en.split('Object.assign(T.en')[1])));
  });

  test('the screens send only to Cameroonian authorities and explain the agreement', () => {
    expect(ui).toContain('sp_a_minsante'); expect(ui).toContain('sp_a_national_reference_lab'); expect(ui).toContain('sp_a_regional_delegation');
    expect(ui).toContain('never a foreign body directly');
    expect(page).toContain('Cameroon–United States Specimen Sharing Agreement');
  });
});
