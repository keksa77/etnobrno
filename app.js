/* Vstup – aplikace pro večer koncertu (Jarmil Škop, TBDB T26-11)
   Jarmil (správce): přihlášení e-mailem a heslem, vidí a spravuje vše (RLS v databázi).
   Vchodař: bez účtu, odkaz z QR kódu  #v=<token>  → jen jedna akce přes funkce v_* . */
'use strict';
var CFG = window.ETNOBRNO_CONFIG, sb = supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, detectSessionInUrl: true } });
var UZIV = null, E = null, AKCE = [], PREHLED = {}, tabJ = 'akce', tabV = 'seznam', hled = '', vysl = '', dlg = {}, TOKEN = null, poll = null;

/* ---------- pomocné ---------- */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function kc(n) { return (Math.round((+n || 0) * 100) / 100).toLocaleString('cs-CZ') + ' Kč'; }
function cas(t) { return t ? new Date(t).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' }) : ''; }
function dat(d) { if (!d) return ''; var p = d.split('-'); return +p[2] + '. ' + (+p[1]) + '. ' + p[0]; }
// České tvary podle počtu: pl(1,'osoba','osoby','osob') → „1 osoba“, 3 → „3 osoby“, 5 → „5 osob“ (nález N6, 28. 11. 2026).
function pl(n, a, b, c) { n = +n || 0; return n + ' ' + (n === 1 ? a : n >= 2 && n <= 4 ? b : c); }
function digits(s) { return String(s || '').replace(/\D/g, ''); }
function fmtKod(s) { s = digits(s); return s.length === 7 ? s.slice(0, 3) + '-' + s.slice(3, 6) + '-' + s.slice(6) : s; }
function dnesISO() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
function bez(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
function $(id) { return document.getElementById(id); }
function app(h) { $('app').innerHTML = h; }
function toast(t, chyba) { var o = $('toast'); o.textContent = t; o.style.background = chyba ? '#b3261e' : ''; o.className = 'on'; clearTimeout(window._tt); window._tt = setTimeout(function () { o.className = ''; }, chyba ? 4000 : 1800); }
function chyba(e) {
  var m = (e && (e.message || e.error_description)) || String(e);
  if (/pristup_neplatny/.test(m)) { TOKEN && renderNeplatny(); return; }
  var preklad = { chybi_duvod: 'Napište důvod.', jen_spravce: 'Tento účet nemá přístup.', cena_neexistuje: 'Cena už neexistuje – obnovte stránku.', host_neexistuje: 'Host už neexistuje – obnovte stránku.', chybi_castka: 'Napište, kolik je skutečně v pokladně.' };
  for (var k in preklad) if (m.indexOf(k) >= 0) m = preklad[k];
  if (/duplicate key/.test(m)) m = 'Už existuje.';
  if (/Failed to fetch|NetworkError/.test(m)) m = 'Není spojení s internetem. Zkuste to znovu.';
  toast(m, true);
}
async function q(p) { var r = await p; if (r.error) throw r.error; return r.data; }
function otevri(h) { $('sheet').innerHTML = h; $('modal').className = 'modal on'; }
function zavri() { stopDikt(); $('modal').className = 'modal'; }
function modalOtevreny() { return $('modal').className.indexOf('on') >= 0; }
// Okno se zavírá jen tlačítkem (Zpět / Zavřít) – klik vedle by zahodil rozepsaná data (Keksa 28. 11. 2026).
function cena(id) { return (E && E.ceny.filter(function (c) { return c.id === id; })[0]) || { nazev: '?', cena: 0, druh: 'vstup' }; }
function verze() { var v = window.ETNOBRNO_VERZE || {}; return '<div class="foot">verze ' + esc(v.build) + ' · ' + esc(v.datum) + '</div>'; }
if (CFG.prostredi) $('dev').innerHTML = '<div class="dev">' + esc(CFG.prostredi) + ' – jen zkušební data</div>';

/* ---------- výpočty (společné) ---------- */
function soucty() {
  var r = { vSale: 0, hot: 0, kat: {} };
  function add(k, n, lidi, kc_) { if (!r.kat[k]) r.kat[k] = { nazev: n, lidi: 0, kc: 0 }; r.kat[k].lidi += lidi; r.kat[k].kc += kc_; r.vSale += lidi; r.hot += kc_; }
  E.lidi.forEach(function (p) { if (!p.prislo) return; var c = cena(p.cenaId);
    add((p.naMiste ? 'D' : p.typ === 'guest' ? 'G' : 'R') + p.cenaId, (p.naMiste ? 'Dopsáno na místě – ' : p.typ === 'guest' ? 'Guest list – ' : 'Rezervace – ') + c.nazev + ' ' + c.cena + ' Kč', p.prislo.osob + (p.prislo.plus1 ? 1 : 0), +p.prislo.castka || 0); });
  E.prodeje.forEach(function (s) { var c = s.cenaId ? cena(s.cenaId) : null;
    if (c && c.druh === 'perm') { if (!r.kat.P) r.kat.P = { nazev: 'Prodej permanentek na místě', lidi: 0, kc: 0 }; r.kat.P.lidi += s.ks; r.kat.P.kc += s.cena * s.ks; r.hot += s.cena * s.ks; r.vSale += s.ks; return; }
    add(c ? 'M' + c.id : 'X' + s.cena + '|' + s.duvod, c ? ((c.id === E.naMisteId ? '' : 'Na místě – ') + c.nazev + ' ' + c.cena + ' Kč') : ('Na místě – ' + s.cena + ' Kč (' + s.duvod + ')'), s.ks, s.cena * s.ks); });
  if (E.kodyPouz) add('K', 'Vstupenky s kódem (QR)', E.kodyPouz, 0);
  if (E.permN) add('PP', 'Příchod na permanentku', E.permN, 0);
  return r;
}
function plan() { var n = 0; E.lidi.forEach(function (p) { if (!p.naMiste) n += p.osob; }); return n + E.kodyCelkem; }
function cenikTab() { var N = [1, 2, 3, 4]; return '<table class="ct"><tr><th>Vstupné</th>' + N.map(function (n) { return '<th class="n">' + n + ' os.</th>'; }).join('') + '</tr>' +
  E.ceny.map(function (c) { var head = '<td><b>' + esc(c.nazev) + '</b></td>'; if (c.druh !== 'vstup') return '<tr class="perm">' + head + '<td class="n" colspan="4">' + c.cena + ' Kč</td></tr>'; if (!+c.cena) return '<tr>' + head + '<td class="n" colspan="4">zdarma</td></tr>';
    return '<tr>' + head + N.map(function (n) { return '<td class="n' + (n === 1 ? ' one' : '') + '">' + c.cena * n + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>'; }

/* =================== START =================== */
function hashToken() { var m = location.hash.match(/v=([0-9a-f]{32,})/); return m ? m[1] : null; }
window.addEventListener('hashchange', function () { start(); });
async function start() {
  clearInterval(poll); poll = null;
  TOKEN = hashToken();
  if (TOKEN) return vStart();
  var s = (await sb.auth.getSession()).data.session;
  if (!s) return renderLogin();
  UZIV = s.user;
  var ok = false; try { ok = await q(sb.rpc('je_spravce')); } catch (e) { }
  if (!ok) { app('<div class="login"><h2>Tento účet nemá přístup</h2><p class="mut">Přihlášen jako ' + esc(s.user.email) + '.</p><button class="btn sec" onclick="odhlasit()">Odhlásit</button></div>'); return; }
  E = null; await nactiSeznam(); renderHome();
}
sb.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_IN' && !TOKEN && !E) start(); });

/* ---------- přihlášení Jarmila ---------- */
// Pořadatel se přihlašuje e-mailem a heslem (Keksa 28. 11. 2026). Odkaz z e-mailu je jen náhradní cesta:
// první přihlášení (heslo ještě není) a zapomenuté heslo – po přihlášení odkazem si heslo nastaví v aplikaci.
function renderLogin(zprava) {
  app('<header><h1>Vstup</h1><p>Přihlášení pro pořadatele</p></header><div class="login"><img class="logo-velke" src="img/etno_logo.png" alt="Etno Brno"><p class="logo-pod">World Music Clubbing</p><div class="card"><form onsubmit="prihlasit();return false">' +
    '<label class="f">E-mail<input id="lE" type="email" autocomplete="username"></label>' +
    '<label class="f">Heslo<input id="lH" type="password" autocomplete="current-password"></label>' +
    '<button class="btn" style="width:100%">Přihlásit</button></form>' +
    '<div id="lM" class="' + (zprava && zprava.err ? 'err' : 'mut') + '" style="margin-top:10px">' + esc(zprava ? zprava.t : '') + '</div>' +
    '<p style="margin:12px 0 0;font-size:13px"><a href="#" onclick="poslatOdkaz();return false">Nemám heslo nebo jsem ho zapomněl – poslat přihlašovací odkaz e-mailem</a></p></div>' +
    '<p class="mut">Jste na vchodu? Načtěte QR kód od pořadatele – přihlášení nepotřebujete.</p></div>' + verze());
}
async function prihlasit() {
  var email = $('lE').value.trim(), heslo = $('lH').value, m = $('lM');
  if (!email || !heslo) { m.className = 'err'; m.textContent = 'Vyplňte e-mail i heslo.'; return; }
  m.className = 'mut'; m.textContent = 'Chvilku…';
  var r = await sb.auth.signInWithPassword({ email: email, password: heslo });
  if (r.error) { m.className = 'err'; m.textContent = /invalid login credentials/i.test(r.error.message) ? 'Špatný e-mail nebo heslo. Heslo ještě nemáte? Použijte odkaz níže.' : 'Nepovedlo se: ' + r.error.message; return; }
  start();
}
async function poslatOdkaz() {
  var email = $('lE').value.trim(), m = $('lM');
  if (!email) { m.className = 'err'; m.textContent = 'Nahoře napište svůj e-mail a klikněte na odkaz znovu.'; return; }
  m.className = 'mut'; m.textContent = 'Chvilku…';
  var r = await sb.auth.signInWithOtp({ email: email, options: { shouldCreateUser: false, emailRedirectTo: location.href.split('#')[0].split('?')[0] } });
  if (r.error) { m.className = 'err'; m.textContent = /not allowed|Signups not allowed|not found/i.test(r.error.message) ? 'Tento e-mail nemá přístup.' : /rate limit|seconds/i.test(r.error.message) ? 'E-mailů bylo poslední dobou moc, zkuste to za hodinu.' : 'Nepovedlo se: ' + r.error.message; return; }
  m.textContent = 'Odkaz je na cestě (e-mail může být anglicky). Otevřete ho na tomto zařízení a pak si nastavte heslo.';
}
function maHeslo() { return !!(UZIV && UZIV.user_metadata && UZIV.user_metadata.heslo_nastaveno); }
function zmenHeslo() {
  otevri('<h3>' + (maHeslo() ? 'Změnit heslo' : 'Nastavit heslo') + '</h3><form onsubmit="ulozHeslo();return false">' +
    '<input type="email" autocomplete="username" value="' + esc(UZIV ? UZIV.email : '') + '" hidden>' +
    '<label class="f">Nové heslo (aspoň 8 znaků)<input id="hN" type="password" autocomplete="new-password" minlength="8"></label>' +
    '<label class="f">Heslo znovu<input id="hZ" type="password" autocomplete="new-password"></label>' +
    '<div class="row"><button class="btn" style="flex:1" id="hB">Uložit heslo</button><button type="button" class="btn sec" onclick="zavri()">Zpět</button></div></form>');
}
async function ulozHeslo() {
  var n = $('hN').value, z = $('hZ').value;
  if (n.length < 8) { toast('Heslo musí mít aspoň 8 znaků.', true); return; }
  if (n !== z) { toast('Hesla se neshodují.', true); return; }
  $('hB').disabled = true;
  var r = await sb.auth.updateUser({ password: n, data: { heslo_nastaveno: true } });
  if (r.error) { $('hB').disabled = false; toast(/same/i.test(r.error.message) ? 'Nové heslo je stejné jako staré.' : 'Nepovedlo se: ' + r.error.message, true); return; }
  UZIV = r.data.user; zavri(); toast('Heslo je uložené.'); if (!E && !naPrip) renderHome();
}
async function odhlasit() { await sb.auth.signOut(); E = null; UZIV = null; renderLogin(); }

/* =================== SPRÁVCE – data =================== */
async function nactiSeznam() {
  AKCE = await q(sb.from('akce').select('id,kapela,datum,klub,zacatek,ukoncena').order('datum', { ascending: false }));
  PREHLED = {}; (await q(sb.rpc('j_prehled'))).forEach(function (r) { PREHLED[r.akce_id] = r; });
}
async function nactiAkci(id) {
  var r = await Promise.all([
    q(sb.from('akce').select('*').eq('id', id).single()),
    q(sb.from('cena').select('*').eq('akce_id', id).order('poradi').order('nazev')),
    q(sb.from('host').select('*').eq('akce_id', id)),
    q(sb.from('kod').select('id,kod,pouzit').eq('akce_id', id).order('kod')),
    q(sb.from('prodej').select('*').eq('akce_id', id).order('cas')),
    q(sb.from('perm_prichod').select('cas').eq('akce_id', id).order('cas')),
    q(sb.from('pristup').select('*').eq('akce_id', id).maybeSingle())
  ]);
  var a = r[0];
  E = { id: a.id, akce: { kapela: a.kapela, datum: a.datum, klub: a.klub, zacatek: (a.zacatek || '').slice(0, 5), pocStav: +a.poc_stav, pokl: poklZDb(a),
      vy: { najem: a.vy_najem, promo_fix: a.vy_promo_fix, promo_plus: a.vy_promo_plus, sms: a.vy_sms, perm: a.vy_perm, pozn: a.vy_pozn || '' } },
    naMisteId: a.na_miste_cena_id, gratisId: a.gratis_cena_id, konec: a.ukoncena, jmenaSmazana: a.jmena_smazana,
    ceny: r[1].map(function (c) { return { id: c.id, nazev: c.nazev, cena: +c.cena, druh: c.druh, poradi: c.poradi }; }),
    lidi: r[2].map(hostZDb), kody: r[3], prodeje: r[4].map(prodejZDb), perm: r[5].map(function (x) { return x.cas; }),
    pristup: r[6] ? { token: r[6].token, platiDo: r[6].plati_do, zrusen: r[6].zrusen } : null };
  E.kodyCelkem = E.kody.length; E.kodyPouz = E.kody.filter(function (k) { return k.pouzit; }).length; E.permN = E.perm.length;
}
function poklZDb(a) { return a.pokl_skutecne == null ? null : { castka: +a.pokl_skutecne, pozn: a.pokl_pozn || '', cas: a.pokl_uzavreno, kdo: a.pokl_kdo || '' }; }
// V15 – uzávěrka pokladny: přepočítaná hotovost proti „má být“ (počáteční stav + tržba v hotovosti).
function uzaverkaInfo(ma) { var u = E.akce.pokl; if (!u) return ''; var r = u.castka - ma;
  return '<div class="note" style="margin-top:8px"><b>Uzavřeno: ' + kc(u.castka) + '</b> · rozdíl <b>' + (r > 0 ? '+' : '') + kc(r) + '</b>' + (r === 0 ? ' (sedí)' : '') +
    '<br><span class="mut">' + esc(u.kdo) + (u.cas ? ' ' + new Date(u.cas).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '') + '</span>' + (u.pozn ? '<br>' + esc(u.pozn) : '') + '</div>'; }
function uzaverkaForm(fn) { var u = E.akce.pokl;
  return '<label class="f" style="margin-top:10px">Skutečně v pokladně – přepočítáno (Kč)<input id="uK" type="number" inputmode="numeric" min="0" value="' + (u ? u.castka : '') + '"></label>' +
    '<label class="f">Poznámka k pokladně<input id="uN" maxlength="500" value="' + esc(u ? u.pozn : '') + '" placeholder="např. chybí 30 Kč, drobné na rozměnění"></label>' +
    '<button class="btn" onclick="' + fn + '(this)">' + (u ? 'Uložit znovu' : 'Uzavřít pokladnu') + '</button>'; }
function uzaverkaHodnota() { var v = $('uK').value; if (v === '' || isNaN(+v) || +v < 0) { toast('Napište, kolik je skutečně v pokladně.', true); return null; } return +v; }
function hostZDb(h) { return { id: h.id, jmeno: h.jmeno, osob: h.osob, plus1: h.plus1, cenaId: h.cena_id, typ: h.typ, naMiste: h.na_miste, pozn: h.pozn,
  prislo: h.prislo_cas ? { osob: h.prislo_osob || 0, plus1: h.prislo_plus1, castka: +h.castka || 0, pozn: h.pozn, cas: h.prislo_cas } : null }; }
function prodejZDb(p) { return { id: p.id, cenaId: p.cena_id, cena: +p.cena, duvod: p.duvod, ks: p.ks, cas: p.cas }; }
async function akt(fn) { try { await fn(); await nactiAkci(E.id); renderJ(); } catch (e) { chyba(e); } }

/* =================== SPRÁVCE – seznam akcí =================== */
function stavAkce(x) { var d = dnesISO(); return x.ukoncena ? 'ukončená' : x.datum === d ? 'dnes' : x.datum > d ? 'nadcházející' : 'proběhlá'; }
function karta(x, hl) { var s = PREHLED[x.id] || { v_sale: 0, hotove: 0, jmen: 0, kodu: 0 }, st = stavAkce(x);
  return '<div class="card' + (hl ? ' today' : '') + '"><div class="row" style="justify-content:space-between;align-items:flex-start"><div onclick="otevriAkci(\'' + x.id + '\')" style="cursor:pointer;flex:1"><div style="font-weight:bold;font-size:17px">' + esc(x.kapela) + '</div><div class="mut">' + dat(x.datum) + (x.zacatek ? ' · ' + x.zacatek.slice(0, 5) : '') + ' · ' + esc(x.klub) + '</div>' +
    (st === 'proběhlá' || st === 'ukončená' ? '<div style="margin-top:4px">' + pl(s.v_sale, 'člověk', 'lidé', 'lidí') + ' · ' + kc(s.hotove) + ' hotově</div>' : '<div class="mut" style="margin-top:4px">' + pl(s.jmen, 'jméno', 'jména', 'jmen') + ' na seznamech · ' + pl(s.kodu, 'vstupenka', 'vstupenky', 'vstupenek') + ' s kódem</div>') + '</div><span class="tag">' + st + '</span></div>' +
    (hl ? '<div class="row" style="margin-top:10px"><button class="btn" style="flex:1" onclick="otevriAkci(\'' + x.id + '\')">Otevřít akci</button><button class="btn" style="flex:1;background:#1c7a4a" onclick="otevriAkci(\'' + x.id + '\',true)">Předat vchodaři (QR)</button></div>' : '') + '</div>'; }
function renderHome() {
  var d = dnesISO(), A = AKCE;
  var dnes = A.filter(function (a) { return a.datum === d; }), bud = A.filter(function (a) { return a.datum > d; }).reverse(), min = A.filter(function (a) { return a.datum < d; });
  var h = '<header><h1>Akce</h1><p>Dnes ' + dat(d) + ' · <a href="#" style="color:#cfe0f0" onclick="renderPrehled();return false">přehled akcí</a> · <a href="#" style="color:#cfe0f0" onclick="renderPripominky();return false">připomínky k aplikaci</a> · <a href="#" style="color:#cfe0f0" onclick="zmenHeslo();return false">heslo</a> · <a href="#" style="color:#cfe0f0" onclick="odhlasit();return false">odhlásit</a></p></header><main>' + (maHeslo() ? '' : '<div class="card" style="background:var(--warb);border-color:#e6c48a"><b>Nastavte si heslo.</b> Pak se budete přihlašovat e-mailem a heslem, bez čekání na e-mail. <button class="btn sm" style="margin-top:8px" onclick="zmenHeslo()">Nastavit heslo</button></div>') + '<button class="btn big" onclick="novaAkce()">+ Nová akce</button>';
  h += '<h3 class="grp">Dnes</h3>' + (dnes.length ? dnes.map(function (x) { return karta(x, true); }).join('') : '<p class="mut">Dnes žádná akce.</p>');
  h += '<h3 class="grp">Nadcházející</h3>' + (bud.length ? bud.map(function (x) { return karta(x, false); }).join('') : '<p class="mut">Žádné.</p>');
  h += '<h3 class="grp">Proběhlé</h3>' + (min.length ? min.map(function (x) { return karta(x, false); }).join('') : '<p class="mut">Žádné.</p>');
  app(h + '</main>' + verze() + fab());
}
async function otevriAkci(id, qr) { try { await nactiAkci(id); tabJ = 'akce'; renderJ(); if (qr) predat(); } catch (e) { chyba(e); } }
async function zpetNaSeznam() { E = null; naPrip = false; naPrehled = false; clearInterval(poll); poll = null; try { await nactiSeznam(); } catch (e) { chyba(e); } renderHome(); }
function novaAkce() {
  otevri('<h3>Nová akce</h3><label class="f">Kapela<input id="naK"></label><label class="f">Datum<input id="naD" type="date" value="' + dnesISO() + '"></label><label class="f">Klub' + klubPole('naL', AKCE[0] ? AKCE[0].klub : '', '') + '</label><div class="f"><label class="f" for="naZ" style="margin:0">Začátek</label>' + krokPole('naZ', '20:00', 'cas') + '</div>' +
    '<div class="f"><label class="f" for="naP" style="margin:0">Počáteční stav pokladny</label>' + krokPole('naP', 2000, 'kc') + '</div>' +
    '<label class="f">Ceník převzít z<select id="naC">' + AKCE.map(function (x) { return '<option value="' + x.id + '">' + esc(x.kapela) + ' ' + dat(x.datum) + '</option>'; }).join('') + '<option value="">– základní ceník –</option></select></label>' +
    '<p class="mut">Seznamy a vstupenky budou prázdné – vložíte je v akci.</p><div class="row"><button class="btn" style="flex:1" onclick="ulozAkci(this)">Založit</button><button class="btn sec" onclick="zavri()">Zpět</button></div>');
}
async function ulozAkci(b) {
  var k = $('naK').value.trim(), d = $('naD').value; if (!k || !d) { toast('Vyplňte kapelu a datum.', true); return; }
  b.disabled = true;
  try { var id = await q(sb.rpc('j_akce_nova', { p_kapela: k, p_datum: d, p_klub: klubHodnota('naL'), p_zacatek: $('naZ').value || null, p_zdroj: $('naC').value || null }));
    await q(sb.from('akce').update({ poc_stav: krokHodnota('naP') }).eq('id', id));
    zavri(); await nactiSeznam(); await otevriAkci(id); } catch (e) { b.disabled = false; chyba(e); }
}

/* =================== SPRÁVCE – akce =================== */
function renderJ() {
  var a = E.akce, tabs = [['akce', 'Akce'], ['seznamy', 'Seznamy'], ['kody', 'Vstupenky'], ['vchodar', 'Vchodař'], ['prubeh', 'Průběh'], ['vyuct', 'Vyúčtování']];
  var h = '<header><button class="back" onclick="zpetNaSeznam()">‹ Všechny akce</button><h1>' + esc(a.kapela) + ' · ' + dat(a.datum) + '</h1><p>' + esc(a.klub) + (a.zacatek ? ' · ' + a.zacatek : '') + ' · ' + stavAkce({ datum: a.datum, ukoncena: E.konec }) + '</p></header><div class="rozc">' +
    tabs.map(function (t) { return '<button class="' + (tabJ === t[0] ? 'on' : '') + '" onclick="tabJ=\'' + t[0] + '\';renderJ();window.scrollTo(0,0)">' + t[1] + '</button>'; }).join('') + '</div><main>';
  h += ({ akce: jAkce, seznamy: jSeznamy, kody: jKody, vchodar: jVchodar, prubeh: jPrubeh, vyuct: jVyuct })[tabJ]();
  app(h + '</main>' + verze() + fab());
  if (tabJ === 'vchodar') kresliQR($('qr'), 5);
  if (tabJ === 'prubeh' && H.on) nactiHistorii();
  $('print').innerHTML = evidence();
  clearInterval(poll); poll = null;
  if (tabJ === 'prubeh' || tabJ === 'vyuct') poll = setInterval(function () { var ae = document.activeElement; if (!modalOtevreny() && document.visibilityState === 'visible' && !(ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName))) nactiAkci(E.id).then(renderJ).catch(function () { }); }, 15000);
}
function jAkce() {
  var a = E.akce;
  var h = '<div class="card"><h2>Akce</h2><div class="grid2">' +
    '<label class="f">Kapela<input value="' + esc(a.kapela) + '" onchange="updAkce({kapela:this.value})"></label>' +
    '<label class="f">Datum<input type="date" value="' + a.datum + '" onchange="updAkce({datum:this.value})"></label>' +
    '<label class="f">Klub' + klubPole('akL', a.klub, 'ulozKlub') + '</label>' +
    '<div class="f"><label class="f" for="akZ" style="margin:0">Začátek</label>' + krokPole('akZ', a.zacatek, 'cas', function (v) { updAkce({ zacatek: v }); }) + '</div>' +
    '</div><label class="f" for="akP" style="margin:6px 0 0">Počáteční stav pokladny</label>' + krokPole('akP', a.pocStav, 'kc', function (v) { updAkce({ poc_stav: v }); }) + '</div>';
  h += '<div class="card"><h2>Ceník</h2><p class="mut">Libovolný počet cenových hladin. Vchodař je uvidí v tabulce 1–4 osoby a jako tlačítka prodeje.</p>';
  E.ceny.forEach(function (c) {
    h += '<div style="border:1px solid var(--line);border-radius:6px;padding:8px;margin-bottom:8px"><input style="width:100%;margin-bottom:6px" value="' + esc(c.nazev) + '" onchange="updCena(\'' + c.id + '\',{nazev:this.value})">' +
      (c.id === E.gratisId ? '<p style="margin:4px 0 8px"><b>0 Kč</b> – zdarma</p>' : krokPole('cP_' + c.id, c.cena, 'kc', function (v) { updCena(c.id, { cena: v }); })) + '<div class="row" style="margin-top:6px"><select onchange="updCena(\'' + c.id + '\',{druh:this.value})"><option value="vstup"' + (c.druh === 'vstup' ? ' selected' : '') + '>vstupné</option><option value="perm"' + (c.druh === 'perm' ? ' selected' : '') + '>permanentka</option></select> ' +
      (c.id === E.naMisteId ? '<span class="tag">plná cena</span>' : c.id === E.gratisId ? '<span class="tag">gratis</span>' : '<button class="btn sm sec" onclick="smazCenu(\'' + c.id + '\')">Smazat</button>') + '</div></div>';
  });
  h += '<p><button class="btn sec" onclick="pridejCenu()">+ Přidat cenu</button></p></div>';
  h += '<div class="card"><h2>Evidence akce (A4 / PDF)</h2><p class="mut">Jedna stránka A4: ceník, seznamy, prodej, vstupenky, permanentky, pokladna. Před akcí jako záložní arch pro vchod, po akci jako záznam. V tisku zvolte „Uložit jako PDF“.</p><button class="btn sec" onclick="tisk()">Vytisknout / uložit PDF</button></div>';
  h += '<div class="card"><h2>Smazat akci</h2><p class="mut">Smaže akci se všemi seznamy a záznamy. Nejde vrátit.</p><button class="btn red" onclick="smazAkci()">Smazat akci</button></div>';
  return h;
}
/* ---------- ovládací prvky pro telefon (Keksa 28. 11. 2026) ---------- */
// Klub: výběr z klubů dřívějších akcí, „+ jiný klub…“ ukáže pole na nový název.
function kluby(akt) { var m = {}; AKCE.forEach(function (x) { if (x.klub) m[x.klub] = 1; }); if (akt) m[akt] = 1; return Object.keys(m).sort(function (a, b) { return a.localeCompare(b, 'cs'); }); }
function klubPole(id, hod, ulozFn) {
  var L = kluby(hod), chg = ulozFn ? ulozFn + '()' : '';
  return '<select id="' + id + '" onchange="if(this.value===\'__jiny\'){$(\'' + id + '_t\').style.display=\'\';$(\'' + id + '_t\').focus();}else{$(\'' + id + '_t\').style.display=\'none\';' + chg + '}">' +
    L.map(function (k) { return '<option' + (k === hod ? ' selected' : '') + '>' + esc(k) + '</option>'; }).join('') + (L.length ? '' : '<option value="" selected>– vyberte –</option>') + '<option value="__jiny">+ jiný klub…</option></select>' +
    '<input id="' + id + '_t" maxlength="120" placeholder="Název nového klubu" style="display:none;margin-top:6px"' + (chg ? ' onchange="' + chg + '"' : '') + '>';
}
function klubHodnota(id) { var v = $(id).value; return (v === '__jiny' ? $(id + '_t').value : v).trim(); }
function ulozKlub() { var k = klubHodnota('akL'); if (k) updAkce({ klub: k }); }
// Jednotný prvek „hodnota + tlačítka“ (Keksa 28. 11. 2026): částky v Kč krok 10 (−100 / −10 / +10 / +100),
// čas krok 10 minut (−10 min / +10 min). Stejný vzhled všude; ukládá se 0,7 s po posledním klepnutí.
var KROK = {};
function krokPole(id, hod, typ, ulozit) {
  KROK[id] = { typ: typ, ulozit: ulozit };
  var D = typ === 'cas' ? [[-10, '−10 min'], [10, '+10 min']] : [[-100, '−100'], [-10, '−10'], [10, '+10'], [100, '+100']];
  var inp = typ === 'cas' ? '<input id="' + id + '" class="kp-val" type="time" step="600" value="' + esc(hod || '20:00') + '" onchange="krokZmena(\'' + id + '\')">'
    : '<div class="kp-kc"><input id="' + id + '" class="kp-val" type="number" inputmode="numeric" min="0" step="10" value="' + zaokr10(hod) + '" onchange="krokZmena(\'' + id + '\')"><span>Kč</span></div>';
  return '<div class="kp">' + inp + '<div class="kp-b" style="grid-template-columns:repeat(' + D.length + ',1fr)">' +
    D.map(function (x) { return '<button type="button" onclick="krokPosun(\'' + id + '\',' + x[0] + ')">' + x[1] + '</button>'; }).join('') + '</div></div>';
}
function zaokr10(v) { return Math.max(0, Math.round((+v || 0) / 10) * 10); }
function krokPosun(id, d) {
  var el = $(id), k = KROK[id];
  if (k.typ === 'cas') { var p = (el.value || '20:00').split(':'), m = (Math.round((+p[0] * 60 + +p[1]) / 10) * 10 + d + 1440) % 1440;
    el.value = ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2); }
  else el.value = zaokr10((+el.value || 0) + d);
  if (k.ulozit) odloz(id, function () { k.ulozit(krokHodnota(id)); });
}
function krokZmena(id) { var k = KROK[id]; if (k.typ !== 'cas') $(id).value = zaokr10($(id).value); if (k.ulozit) odloz(id, function () { k.ulozit(krokHodnota(id)); }, 0); }
function krokHodnota(id) { return KROK[id].typ === 'cas' ? ($(id).value || null) : zaokr10($(id).value); }
var _odloz = {}; function odloz(k, fn, ms) { clearTimeout(_odloz[k]); _odloz[k] = setTimeout(fn, ms == null ? 700 : ms); }
function updAkce(o) { if (o.kapela !== undefined && !o.kapela.trim()) { toast('Kapela nesmí být prázdná.', true); return; } akt(function () { return q(sb.from('akce').update(o).eq('id', E.id)); }); }
function updCena(id, o) { if (o.nazev !== undefined && !o.nazev.trim()) { toast('Název nesmí být prázdný.', true); return; } akt(function () { return q(sb.from('cena').update(o).eq('id', id)); }); }
function pridejCenu() { akt(function () { return q(sb.from('cena').insert({ akce_id: E.id, nazev: 'Nová cena', cena: 0, druh: 'vstup', poradi: E.ceny.length })); }); }
function smazCenu(id) {
  if (E.lidi.some(function (p) { return p.cenaId === id; })) { toast('Tuto cenu má někdo v seznamu. Nejdřív mu změňte cenu.', true); return; }
  if (!confirm('Smazat cenu „' + cena(id).nazev + '“?')) return;
  akt(function () { return q(sb.from('cena').delete().eq('id', id)); });
}
// Smazání akce má dvě pojistky (Keksa 28. 11. 2026): 1. okno s tím, co se smaže, 2. ještě jednou „Opravdu?“.
// Výchozí (modré) tlačítko je vždy „Ne, nechat“.
function smazAkci() {
  var n = E.lidi.length, p = E.prodeje.length, k = E.kodyCelkem;
  otevri('<h3>Smazat akci?</h3><p><b>' + esc(E.akce.kapela) + ' · ' + dat(E.akce.datum) + '</b></p><p>Smaže se akce se vším: ' + pl(n, 'jméno', 'jména', 'jmen') + ' na seznamech, ' + pl(k, 'vstupenka', 'vstupenky', 'vstupenek') + ', ' + pl(p, 'zápis', 'zápisy', 'zápisů') + ' prodeje, vyúčtování a pokladna. <b>Nejde to vrátit.</b></p>' +
    '<div class="row"><button class="btn" style="flex:1" onclick="zavri()">Ne, nechat</button><button class="btn red" onclick="smazAkci2()">Smazat…</button></div>');
}
function smazAkci2() {
  otevri('<h3>Opravdu smazat?</h3><p>Ptám se ještě jednou: akce <b>' + esc(E.akce.kapela) + ' · ' + dat(E.akce.datum) + '</b> se smaže natrvalo.</p>' +
    '<div class="row"><button class="btn" style="flex:1" onclick="zavri()">Ne, nechat</button><button class="btn red" onclick="smazAkciTed(this)">Ano, smazat natrvalo</button></div>');
}
async function smazAkciTed(b) { b.disabled = true;
  try { await q(sb.from('akce').delete().eq('id', E.id)); zavri(); toast('Akce smazána.'); zpetNaSeznam(); } catch (e) { b.disabled = false; chyba(e); }
}
function cenaSelect(sel, id) { return '<select' + (id ? ' id="' + id + '"' : '') + '>' + E.ceny.filter(function (c) { return c.druh === 'vstup'; }).map(function (c) { return '<option value="' + c.id + '"' + (c.id === sel ? ' selected' : '') + '>' + esc(c.nazev) + ' ' + c.cena + ' Kč</option>'; }).join('') + '</select>'; }
function jSeznamy() {
  var h = E.jmenaSmazana ? '<div class="note">Jména hostů byla 90 dní po akci automaticky smazána. Počty a částky zůstaly.</div>' : '';
  [['rez', 'Rezervace'], ['guest', 'Guest list (zdarma)']].forEach(function (t) {
    var L = E.lidi.filter(function (p) { return p.typ === t[0]; }).sort(function (a, b) { return a.jmeno.localeCompare(b.jmeno, 'cs'); });
    h += '<div class="card"><h2>' + t[1] + ' <span class="mut">(' + pl(L.reduce(function (s, p) { return s + p.osob; }, 0), 'osoba', 'osoby', 'osob') + ')</span></h2>';
    L.forEach(function (p) {
      h += '<div style="border-bottom:1px solid var(--line);padding:8px 0"><input style="width:100%" value="' + esc(p.jmeno) + '" onchange="updHost(\'' + p.id + '\',{jmeno:this.value})">' +
        (p.naMiste ? '<span class="tag new">dopsáno na místě</span>' : '') + (p.prislo ? '<span class="tag ok">přišlo ' + (p.prislo.osob + (p.prislo.plus1 ? 1 : 0)) + '</span>' : '') +
        '<div class="row" style="margin-top:6px">Osob <input type="number" min="1" max="99" style="width:60px" value="' + p.osob + '" onchange="updHost(\'' + p.id + '\',{osob:Math.max(1,+this.value||1)})">' +
        '<label style="display:flex;gap:4px;align-items:center"><input type="checkbox" ' + (p.plus1 ? 'checked' : '') + ' onchange="updHost(\'' + p.id + '\',{plus1:this.checked})">+1</label>' +
        cenaSelect(p.cenaId).replace('<select', '<select onchange="updHost(\'' + p.id + '\',{cena_id:this.value})"') +
        ' <button class="btn sm sec" onclick="smazHost(\'' + p.id + '\')">×</button></div>' +
        '<input style="width:100%;margin-top:6px" maxlength="500" placeholder="Poznámka pro vchodaře (např. má QR, od kapely)" value="' + esc(p.pozn || '') + '" onchange="updHost(\'' + p.id + '\',{pozn:this.value.trim()})"></div>';
    });
    h += '<p class="mut" style="margin-top:12px">Přidat víc jmen najednou – vložte z mailu nebo tabulky, jedno na řádek. Číslo na konci řádku = počet osob, „+1“ = smí mít doprovod, text v závorce = poznámka.</p>' +
      '<textarea id="vloz_' + t[0] + '" rows="3" placeholder="' + (t[0] === 'rez' ? 'Jana Nováková 2 (má QR)' : 'Petr Svoboda +1') + '"></textarea>' +
      '<div class="row" style="margin-top:8px">Cena: ' + cenaSelect(t[0] === 'rez' ? E.naMisteId : E.gratisId, 'vc_' + t[0]) + ' <button class="btn" onclick="vloz(\'' + t[0] + '\')">Přidat</button></div></div>';
  });
  return h;
}
function updHost(id, o) { if (o.jmeno !== undefined && !o.jmeno.trim()) { toast('Jméno nesmí být prázdné.', true); return; } akt(function () { return q(sb.from('host').update(o).eq('id', id)); }); }
function smazHost(id) { var p = E.lidi.filter(function (x) { return x.id === id; })[0]; if (!confirm('Smazat ' + p.jmeno + ' ze seznamu?')) return; akt(function () { return q(sb.from('host').delete().eq('id', id)); }); }
function vloz(typ) {
  var cid = $('vc_' + typ).value, rows = [];
  $('vloz_' + typ).value.split(/\n/).forEach(function (r) { r = r.trim(); if (!r) return; var pozn = [];
    r = r.replace(/\(([^)]*)\)/g, function (x, t) { if (t.trim()) pozn.push(t.trim()); return ' '; }).replace(/\s+/g, ' ').trim(); var plus = /\+\s*1\b/.test(r); r = r.replace(/\+\s*1\b/, '').trim(); var m = r.match(/^(.*?)[\s,;\t]+(\d{1,2})$/);
    var j = (m ? m[1] : r).trim(); if (j) rows.push({ akce_id: E.id, jmeno: j.slice(0, 120), osob: m ? Math.max(1, +m[2]) : 1, plus1: plus, cena_id: cid, typ: typ, pozn: pozn.join('; ').slice(0, 500) }); });
  if (!rows.length) { toast('Nic k přidání.', true); return; }
  akt(async function () { await q(sb.from('host').insert(rows)); toast('Přidáno: ' + rows.length); });
}
function jKody() {
  return '<div class="card"><h2>Vstupenky s QR kódem</h2><p class="mut">Každá vstupenka má QR kód a k němu unikátní číselný kód. Vložte seznam platných kódů – oddělené mezerou, čárkou nebo řádkem.</p>' +
    '<div class="stats"><div class="stat"><b>' + E.kodyCelkem + '</b><span>platných</span></div><div class="stat"><b>' + E.kodyPouz + '</b><span>odbaveno</span></div><div class="stat"><b>' + (E.kodyCelkem - E.kodyPouz) + '</b><span>zbývá</span></div></div>' +
    '<label class="f">Nebo načíst ze souboru od prodejce (CSV, Excel .xlsx)<input type="file" accept=".csv,.txt,.xlsx" onchange="kodyZeSouboru(this)"></label>' +
    '<textarea id="kodyIn" rows="3" placeholder="123-456-7, 234-567-8 …"></textarea><p><button class="btn" onclick="pridejKody()">Přidat kódy</button></p>' +
    '<table><tr><th>Kód</th><th>Stav</th><th></th></tr>' + E.kody.map(function (k) { return '<tr><td>' + fmtKod(k.kod) + '</td><td>' + (k.pouzit ? '<span class="tag ok">odbaveno ' + cas(k.pouzit) + '</span>' : '—') + '</td><td>' + (k.pouzit ? '' : '<button class="btn sm sec" onclick="smazKod(\'' + k.id + '\')">×</button>') + '</td></tr>'; }).join('') + '</table></div>';
}
function pridejKody() {
  var t = $('kodyIn').value, mam = {}, rows = [];
  E.kody.forEach(function (k) { mam[k.kod] = 1; });
  (t.match(/\d[\d\- ]{2,}\d/g) || []).forEach(function (x) { var d = digits(x); if (d.length < 4 || d.length > 20 || mam[d]) return; mam[d] = 1; rows.push({ akce_id: E.id, kod: d }); });
  if (!rows.length) { toast('Žádné nové kódy.', true); return; }
  akt(async function () { await q(sb.from('kod').insert(rows)); toast('Přidáno kódů: ' + rows.length); });
}
// J7 – kódy ze souboru (Keksa 28. 11. 2026). Formát exportu prodejců zatím neznáme, proto se kódy jen předvyplní
// do pole ke kontrole; přidají se až tlačítkem. Bere buňky, které obsahují jen číslice, pomlčky a mezery (4–20 číslic),
// a vynechá data typu 2026-11-19. Excel (.xlsx) je ZIP s XML – rozbalí ho prohlížeč (DecompressionStream), bez knihovny.
async function kodyZeSouboru(inp) {
  var f = inp.files && inp.files[0]; if (!f) return;
  try {
    var bunky = /\.xlsx$/i.test(f.name) ? await xlsxBunky(await f.arrayBuffer()) : (await f.text()).split(/[\r\n;,\t"]+/);
    var mam = {}, ven = [];
    bunky.forEach(function (b) { b = String(b).trim(); if (!/^\d[\d\- ]*\d$/.test(b) || /^\d{4}-\d{1,2}-\d{1,2}$/.test(b)) return; var d = digits(b); if (d.length < 4 || d.length > 20 || mam[d]) return; mam[d] = 1; ven.push(fmtKod(d)); });
    if (!ven.length) { toast('V souboru jsem nenašel žádné kódy.', true); return; }
    $('kodyIn').value = ven.join('\n'); toast('Načteno ' + ven.length + ' kódů – zkontrolujte a klepněte Přidat kódy.');
  } catch (e) { toast('Soubor nejde přečíst. Uložte ho jako CSV a zkuste znovu.', true); }
  inp.value = '';
}
async function xlsxBunky(buf) {
  var dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder(), e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('není xlsx');
  var n = dv.getUint16(e + 10, true), p = dv.getUint32(e + 16, true), soubory = {};
  for (var i = 0; i < n; i++) {
    var met = dv.getUint16(p + 10, true), vel = dv.getUint32(p + 20, true), ln = dv.getUint16(p + 28, true), lx = dv.getUint16(p + 30, true), lk = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    soubory[dec.decode(u8.subarray(p + 46, p + 46 + ln))] = { met: met, vel: vel, off: off }; p += 46 + ln + lx + lk;
  }
  async function cti(jm) { var s = soubory[jm]; if (!s) return ''; var o = s.off + 30 + dv.getUint16(s.off + 26, true) + dv.getUint16(s.off + 28, true), d = u8.slice(o, o + s.vel);
    if (s.met === 0) return dec.decode(d);
    return await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text(); }
  var xml = function (t) { return new DOMParser().parseFromString(t, 'application/xml'); }, ss = [], ven = [];
  var sst = await cti('xl/sharedStrings.xml'); if (sst) Array.prototype.forEach.call(xml(sst).getElementsByTagName('si'), function (si) { ss.push(si.textContent); });
  for (var jm in soubory) { if (!/^xl\/worksheets\/sheet\d*\.xml$/.test(jm)) continue;
    Array.prototype.forEach.call(xml(await cti(jm)).getElementsByTagName('c'), function (c) { var t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
      if (t === 's' && v) ven.push(ss[+v.textContent] || ''); else if (t === 'inlineStr') ven.push(c.textContent); else if (v) ven.push(v.textContent); }); }
  return ven;
}
function smazKod(id) { akt(function () { return q(sb.from('kod').delete().eq('id', id)); }); }
function odkazVchodare() { return location.href.split('#')[0].split('?')[0] + '#v=' + E.pristup.token; }
function platny() { return E.pristup && !E.pristup.zrusen && new Date(E.pristup.platiDo) > new Date(); }
function jVchodar() {
  var h = '<div class="card"><h2>Přístup pro vchodaře</h2>';
  if (!platny()) h += '<p>' + (E.pristup && E.pristup.zrusen ? 'Přístup je zrušený. ' : E.pristup ? 'Platnost přístupu skončila. ' : '') + 'Vchodař nemá přístup.</p><button class="btn" onclick="novyPristup()">Vytvořit přístup</button>';
  else h += '<p class="mut">Vchodař načte QR kód fotoaparátem telefonu a otevře se mu jen tato akce. Nic neinstaluje, nemá účet.</p><div id="qr" style="text-align:center;margin:10px 0"></div>' +
    '<p class="mut">Platí do ' + new Date(E.pristup.platiDo).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) + '.</p>' +
    '<div class="row"><button class="btn" style="background:#1c7a4a" onclick="predat()">QR přes celou obrazovku</button><button class="btn sec" onclick="kopirujOdkaz()">Zkopírovat odkaz</button><button class="btn red" onclick="zrusPristup()">Zrušit přístup</button></div>';
  h += '</div><div class="card"><h2>Co vchodař vidí</h2><p><b>Vidí:</b> kapelu a datum, ceník, seznamy jmen s počtem osob a +1, kontrolu vstupenek, prodej na místě, počet lidí v sále, počáteční stav a hotovost v pokladně.<br><b>Nevidí:</b> vyúčtování, seznam kódů, jiné akce, nastavení.</p></div>';
  h += '<div class="card"><h2>Konec akce</h2><p class="mut">Po ukončení vchodaři přístup zanikne. Vy máte vše dál.</p>' + (E.konec ? '<p><b>Akce je ukončená.</b></p><button class="btn sec" onclick="updAkce({ukoncena:false})">Znovu otevřít</button>' : '<button class="btn red" onclick="if(confirm(\'Ukončit akci? Vchodař ztratí přístup.\'))updAkce({ukoncena:true})">Ukončit akci</button>') + '</div>';
  return h;
}
async function novyPristup() { try { await q(sb.rpc('j_pristup_novy', { p_akce: E.id })); await nactiAkci(E.id); renderJ(); } catch (e) { chyba(e); } }
function zrusPristup() { if (!confirm('Zrušit přístup vchodaře? Hned přestane vidět akci.')) return; akt(function () { return q(sb.from('pristup').update({ zrusen: true }).eq('akce_id', E.id)); }); }
function kopirujOdkaz() { var t = document.createElement('textarea'); t.value = odkazVchodare(); document.body.appendChild(t); t.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) { } t.remove(); toast(ok ? 'Odkaz zkopírován.' : 'Kopírování nešlo.', !ok); }
function kresliQR(el, cell) { if (!el || !platny()) return; var o = qrcode(0, 'M'); o.addData(odkazVchodare()); o.make(); el.innerHTML = o.createSvgTag({ cellSize: cell, margin: 2 }); }
async function predat() {
  if (!platny()) { try { await q(sb.rpc('j_pristup_novy', { p_akce: E.id })); await nactiAkci(E.id); renderJ(); } catch (e) { return chyba(e); } }
  otevri('<div style="text-align:center"><h3>' + esc(E.akce.kapela) + ' · ' + dat(E.akce.datum) + '</h3><div class="bigqr" id="bigqr"></div><p><b>Vchodař: namiřte fotoaparát telefonu na kód a otevřete odkaz.</b><br><span class="mut">Nic se neinstaluje. Platí do ' + new Date(E.pristup.platiDo).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) + '.</span></p><button class="btn" onclick="zavri()">Hotovo</button></div>');
  kresliQR($('bigqr'), 8);
}
function jPrubeh() {
  var s = soucty(), ud = [];
  E.lidi.forEach(function (p) { if (p.prislo) ud.push({ t: p.prislo.cas, x: esc(p.jmeno) + ' – ' + (p.prislo.osob + (p.prislo.plus1 ? 1 : 0)) + ' os., ' + kc(p.prislo.castka) + (p.naMiste ? ' <span class="tag new">dopsáno na místě</span>' : '') + (p.prislo.pozn ? '<div class="note">' + esc(p.prislo.pozn) + '</div>' : ''),
    b: '<button class="btn sm sec" onclick="opravOdbav(\'' + p.id + '\')">Opravit</button>' }); });
  E.prodeje.forEach(function (x) { var c = x.cenaId ? cena(x.cenaId) : null; ud.push({ t: x.cas, x: 'Prodej ' + x.ks + '× ' + (c ? esc(c.nazev) + ' ' : '') + kc(x.cena) + (x.duvod ? ' <span class="tag new">' + esc(x.duvod) + '</span>' : ''),
    b: '<button class="btn sm sec" onclick="jSmazProdej(\'' + x.id + '\')">Smazat</button>' }); });
  E.kody.forEach(function (k) { if (k.pouzit) ud.push({ t: k.pouzit, x: 'Vstupenka ' + fmtKod(k.kod) }); });
  E.perm.forEach(function (t) { ud.push({ t: t, x: 'Příchod na permanentku' }); });
  ud.sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
  return '<div class="stats"><div class="stat"><b>' + s.vSale + '</b><span>v sále</span></div><div class="stat"><b>' + plan() + '</b><span>plán (seznamy + vstupenky)</span></div><div class="stat"><b>' + kc((E.akce.pocStav || 0) + s.hot) + '</b><span>má být v pokladně</span></div></div>' +
    '<div class="card"><h2>Co se děje u vchodu</h2><p class="mut">Obnovuje se samo každých 15 s. Chybný zápis opravíte tlačítkem vpravo – i po ukončení akce.</p>' + (ud.length ? '<table>' + ud.map(function (u) { return '<tr><td style="width:60px" class="mut">' + cas(u.t) + '</td><td>' + u.x + '</td><td style="width:1%;text-align:right">' + (u.b || '') + '</td></tr>'; }).join('') + '</table>' : '<p class="mut">Zatím nikdo neprošel.</p>') + '</div>' + hKarta();
}
// J14 – Jarmil opraví odbavení a smaže chybný prodej (Keksa 28. 11. 2026). Správce má na tabulky plná práva (RLS).
function opravOdbav(id) {
  var p = E.lidi.filter(function (x) { return x.id === id; })[0]; if (!p || !p.prislo) return;
  otevri('<h3>Opravit: ' + esc(p.jmeno) + '</h3><p class="mut">Na seznamu ' + p.osob + ' os.' + (p.plus1 ? ', smí mít +1' : '') + ' · ' + (cena(p.cenaId).cena ? cena(p.cenaId).cena + ' Kč/os.' : 'zdarma') + '</p>' +
    '<label class="f">Přišlo osob<input id="oO" type="number" min="0" max="99" value="' + p.prislo.osob + '"></label>' +
    (p.plus1 || p.prislo.plus1 ? '<label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" id="oP"' + (p.prislo.plus1 ? ' checked' : '') + ' style="width:22px;height:22px"> Přišel i doprovod (+1)</label>' : '') +
    '<label class="f">Vybráno hotově (Kč)<input id="oK" type="number" min="0" value="' + p.prislo.castka + '"></label>' +
    '<label class="f">Poznámka<input id="oN" maxlength="500" value="' + esc(p.pozn || '') + '"></label>' +
    '<div class="row"><button class="btn" style="flex:1" onclick="ulozOpravu(\'' + id + '\',this)">Uložit</button><button class="btn sec" onclick="ulozOpravu(\'' + id + '\',this,true)">Zrušit odbavení</button><button class="btn sec" onclick="zavri()">Zpět</button></div>');
}
function ulozOpravu(id, b, zrusit) {
  var o = Math.min(99, Math.max(0, +$('oO').value || 0)), pl = $('oP') ? $('oP').checked : false, k = Math.max(0, +$('oK').value || 0), n = $('oN').value.trim(), zm;
  if (zrusit || (!o && !pl)) { if (!confirm('Zrušit odbavení? Host bude znovu jako nepříchozí.')) return; zm = { prislo_osob: null, prislo_plus1: false, castka: null, prislo_cas: null, pozn: n }; }
  else zm = { prislo_osob: o, prislo_plus1: pl, castka: k, pozn: n };
  b.disabled = true; zavri(); akt(function () { return q(sb.from('host').update(zm).eq('id', id)); }).then(function () { toast('Opraveno.'); });
}
function jSmazProdej(id) { if (!confirm('Smazat tento prodej? Odečte se z tržby.')) return; akt(function () { return q(sb.from('prodej').delete().eq('id', id)); }).then(function () { toast('Prodej smazán.'); }); }
function jVyuct() {
  var s = soucty(), rows = '', ma = (E.akce.pocStav || 0) + s.hot;
  Object.keys(s.kat).forEach(function (k) { var x = s.kat[k]; rows += '<tr><td>' + esc(x.nazev) + '</td><td class="n">' + x.lidi + '</td><td class="n">' + kc(x.kc) + '</td></tr>'; });
  return '<div class="card"><h2>Vyúčtování – skutečnost</h2><table><tr><th>Kategorie</th><th class="n">Lidí</th><th class="n">Hotově</th></tr>' + (rows || '<tr><td colspan="3" class="mut">Zatím nic.</td></tr>') +
    '<tr><th>Celkem</th><th class="n"><b>' + s.vSale + '</b></th><th class="n"><b>' + kc(s.hot) + '</b></th></tr></table></div>' +
    '<div class="card"><h2>Pokladna</h2><table><tr><td>Počáteční stav</td><td class="n">' + kc(E.akce.pocStav) + '</td></tr><tr><td>Tržba v hotovosti</td><td class="n">' + kc(s.hot) + '</td></tr><tr><th>Má být v pokladně</th><th class="n"><b>' + kc(ma) + '</b></th></tr></table>' +
    uzaverkaInfo(ma) + uzaverkaForm('jUzaverka') + '</div>' + jVyPolozky() +
    '<div class="card"><h2>Plán × skutečnost</h2><table><tr><th></th><th class="n">Plán</th><th class="n">Přišlo</th></tr>' +
    '<tr><td>Rezervace a guest list (osob)</td><td class="n">' + E.lidi.filter(function (p) { return !p.naMiste; }).reduce(function (a, p) { return a + p.osob; }, 0) + '</td><td class="n">' + E.lidi.filter(function (p) { return p.prislo && !p.naMiste; }).reduce(function (a, p) { return a + p.prislo.osob + (p.prislo.plus1 ? 1 : 0); }, 0) + '</td></tr>' +
    '<tr><td>Vstupenky s kódem</td><td class="n">' + E.kodyCelkem + '</td><td class="n">' + E.kodyPouz + '</td></tr></table></div>' +
    '';
}
function jUzaverka(b) { var v = uzaverkaHodnota(); if (v === null) return; b.disabled = true;
  akt(function () { return q(sb.from('akce').update({ pokl_skutecne: v, pokl_pozn: $('uN').value.trim(), pokl_uzavreno: new Date().toISOString(), pokl_kdo: 'EtnoBrno' }).eq('id', E.id)); }).then(function () { toast('Pokladna uzavřena.'); }); }
// J11 – položky, které Jarmil jen zapíše. Aplikace z nich nic nepočítá, dokud není známý výpočet (Keksa 20. a 28. 11. 2026).
var VY = [['najem', 'Nájem'], ['promo_fix', 'Promo fix'], ['promo_plus', 'Promo plus'], ['sms', 'SMS tržba'], ['perm', 'Permanentky']];
function jVyPolozky() {
  var v = E.akce.vy;
  return '<div class="card"><h2>Další položky vyúčtování</h2><p class="mut">Zapisujete vy, jako na papírovém archu (i se znaménkem, např. nájem −2000). Aplikace je uloží a vytiskne, ale nic z nich nepočítá, dokud nebude jasné, jak se počítají.</p><div class="grid2">' +
    VY.map(function (x) { return '<label class="f">' + x[1] + ' (Kč)<input type="number" step="any" value="' + (v[x[0]] == null ? '' : +v[x[0]]) + '" onchange="updAkce({vy_' + x[0] + ':this.value===\'\'?null:+this.value})"></label>'; }).join('') +
    '</div><label class="f">Poznámka k vyúčtování<textarea rows="2" maxlength="2000" onchange="updAkce({vy_pozn:this.value.trim()})">' + esc(v.pozn) + '</textarea></label></div>';
}

/* ---------- historie změn akce (Keksa 28. 11. 2026) ---------- */
// Záznamy zapisuje databáze (tabulka historie, migrace 0800). Tady se jen čtou a převádějí do češtiny.
var H = { on: false, kdo: '', data: [], akce: null };
function hKarta() {
  if (!H.on) return '<div class="card"><h2>Historie změn</h2><p class="mut">Všechno, co se u akce stalo: kdo, kdy a co změnil – i opravy a smazané zápisy.</p><button class="btn sec" onclick="H.on=true;renderJ()">Zobrazit historii</button></div>';
  var L = H.akce === E.id ? H.data.filter(function (r) { return !H.kdo || (H.kdo === 'vchodař' ? r.kdo === 'vchodař' : r.kdo !== 'vchodař'); }) : [];
  return '<div class="card"><h2>Historie změn</h2><div class="row" style="margin-bottom:8px"><select onchange="H.kdo=this.value;renderJ()">' +
    [['', 'všichni'], ['vchodař', 'jen vchodař'], ['spravce', 'jen správce a systém']].map(function (o) { return '<option value="' + o[0] + '"' + (H.kdo === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
    '</select><button class="btn sm sec" onclick="H.on=false;renderJ()">Skrýt</button></div><div id="hist">' + (L.length ? hTabulka(L) : '<p class="mut">Načítám…</p>') + '</div></div>';
}
async function nactiHistorii() {
  try { var d = await q(sb.from('historie').select('cas,kdo,tabulka,operace,data').eq('akce_id', E.id).order('cas', { ascending: false }).order('id', { ascending: false }).limit(1000));
    H.data = d; H.akce = E.id;
    var L = d.filter(function (r) { return !H.kdo || (H.kdo === 'vchodař' ? r.kdo === 'vchodař' : r.kdo !== 'vchodař'); });
    if ($('hist')) $('hist').innerHTML = L.length ? hTabulka(L) : '<p class="mut">Zatím žádné záznamy.</p>';
  } catch (e) { chyba(e); }
}
function hTabulka(L) {
  var dnes = dnesISO();
  return '<table>' + L.map(function (r) { var t = hPopis(r); if (!t) return ''; var c = new Date(r.cas), den = c.toISOString().slice(0, 10) === dnes ? '' : c.getDate() + '. ' + (c.getMonth() + 1) + '. ';
    return '<tr><td style="width:64px;white-space:nowrap" class="mut">' + den + cas(r.cas) + '</td><td>' + t + '<div class="mut" style="font-size:12px">' + esc(r.kdo) + '</div></td></tr>'; }).join('') + '</table>';
}
function hKc(v) { return v == null ? '–' : kc(v); }
function hCena(id) { var c = E.ceny.filter(function (x) { return x.id === id; })[0]; return c ? c.nazev + ' ' + c.cena + ' Kč' : 'smazaná cena'; }
function hZmeny(st, nv, P) { return Object.keys(nv).filter(function (k) { return P[k]; }).map(function (k) { var f = P[k][1] || function (v) { return v == null || v === '' ? '–' : esc(v); };
  return P[k][0] + ': ' + f(st[k]) + ' → ' + f(nv[k]); }).join('; '); }
function hPopis(r) {
  var d = r.data || {}, o = r.operace, t = r.tabulka, n = d.nove || {}, st = d.stare || {}, j = esc(d.jmeno || '');
  if (t === 'akce') {
    if (o === 'INSERT') return '<b>Akce založena</b>: ' + esc(d.kapela) + ', ' + dat(d.datum);
    if ('ukoncena' in n) return n.ukoncena ? '<b>Akce ukončena</b> – vchodař ztratil přístup' : '<b>Akce znovu otevřena</b>';
    if ('jmena_smazana' in n) return 'Jména hostů smazána (90 dní po akci)';
    if ('pokl_skutecne' in n || 'pokl_uzavreno' in n) return '<b>Uzávěrka pokladny</b>: skutečně ' + hKc(n.pokl_skutecne != null ? n.pokl_skutecne : st.pokl_skutecne) + (n.pokl_pozn ? ' – ' + esc(n.pokl_pozn) : '');
    var a = hZmeny(st, n, { kapela: ['Kapela'], datum: ['Datum', dat], klub: ['Klub'], zacatek: ['Začátek', function (v) { return v ? String(v).slice(0, 5) : '–'; }], poc_stav: ['Počáteční stav pokladny', hKc],
      vy_najem: ['Nájem', hKc], vy_promo_fix: ['Promo fix', hKc], vy_promo_plus: ['Promo plus', hKc], vy_sms: ['SMS tržba', hKc], vy_perm: ['Permanentky (Kč)', hKc], vy_pozn: ['Poznámka k vyúčtování'] });
    return a ? 'Akce – ' + a : ''; // technické změny (vazby na ceny) nezobrazovat
  }
  if (t === 'cena') {
    if (o === 'INSERT') return 'Nová cena v ceníku: ' + esc(d.nazev) + ' ' + hKc(d.cena);
    if (o === 'DELETE') return 'Smazána cena: ' + esc(d.nazev) + ' ' + hKc(d.cena);
    return 'Ceník – ' + (d.nazev ? esc(d.nazev) + ': ' : '') + (hZmeny(st, n, { nazev: ['Název'], cena: ['Cena', hKc], druh: ['Druh', function (v) { return v === 'perm' ? 'permanentka' : 'vstupné'; }] }) || 'pořadí');
  }
  if (t === 'host') {
    if (o === 'INSERT') return d.na_miste ? '<b>Host navíc</b>: ' + esc(d.jmeno) + ', ' + pl(d.prislo_osob || d.osob, 'osoba', 'osoby', 'osob') + ', ' + hKc(d.castka) + ' (' + hCena(d.cena_id) + ')' + (d.pozn ? ' – ' + esc(d.pozn) : '')
      : 'Přidáno na ' + (d.typ === 'guest' ? 'guest list' : 'rezervace') + ': ' + esc(d.jmeno) + ', ' + pl(d.osob, 'osoba', 'osoby', 'osob') + (d.plus1 ? ' +1' : '') + (d.pozn ? ' – ' + esc(d.pozn) : '');
    if (o === 'DELETE') return 'Smazáno ze seznamu: ' + esc(d.jmeno);
    if ('prislo_cas' in n && n.prislo_cas && !st.prislo_cas) return '<b>Odbaven</b> ' + j + ': ' + pl((n.prislo_osob || 0) + (n.prislo_plus1 ? 1 : 0), 'osoba', 'osoby', 'osob') + ', ' + hKc(n.castka) + (n.pozn ? ' – ' + esc(n.pozn) : '');
    if ('prislo_cas' in n && !n.prislo_cas) return '<b>Zrušeno odbavení</b> ' + j;
    var z = hZmeny(st, n, { prislo_osob: ['přišlo osob'], prislo_plus1: ['doprovod', function (v) { return v ? 'ano' : 'ne'; }], castka: ['vybráno', hKc], jmeno: ['jméno'], osob: ['osob na seznamu'],
      plus1: ['smí +1', function (v) { return v ? 'ano' : 'ne'; }], cena_id: ['cena', hCena], pozn: ['poznámka'], typ: ['seznam'] });
    return ('prislo_osob' in n || 'castka' in n ? '<b>Opraveno odbavení</b> ' : 'Upraveno ') + j + (z ? ': ' + z : '');
  }
  if (t === 'prodej') { var p = d.ks + '× ' + (d.cena_id ? esc(hCena(d.cena_id).replace(/ \d+ Kč$/, '')) + ' ' : '') + hKc(d.cena) + (d.duvod ? ' (' + esc(d.duvod) + ')' : '');
    return o === 'DELETE' ? '<b>Smazán prodej</b> ' + p : o === 'INSERT' ? 'Prodej ' + p : 'Prodej upraven'; }
  if (t === 'perm_prichod') return o === 'DELETE' ? 'Smazán příchod na permanentku' : 'Příchod na permanentku';
  if (t === 'pristup') { if (o === 'INSERT') return 'Vytvořen přístup vchodaře';
    if (n.zrusen === true) return '<b>Zrušen přístup vchodaře</b>'; if ('token' in n) return 'Nový přístup vchodaře (starý odkaz přestal platit)'; return 'Přístup vchodaře obnoven'; }
  if (t === 'kod') { if (o === 'INSERT') return 'Přidáno ' + pl((d.kody || []).length, 'kód', 'kódy', 'kódů') + ' vstupenek';
    if (o === 'DELETE') return 'Smazáno ' + pl((d.kody || []).length, 'kód', 'kódy', 'kódů') + ': ' + (d.kody || []).map(fmtKod).join(', ');
    return (n.pouzit ? 'Vstupenka ' + fmtKod(d.kod || '') + ' odbavena' : 'Vstupenka ' + fmtKod(d.kod || '') + ' vrácena'); }
  return esc(t + ' ' + o);
}

/* ---------- evidence A4 ---------- */
function evidence() {
  var a = E.akce, s = soucty(), now = new Date();
  function ck(x) { return x ? '☑' : '☐'; }
  var h = '<div class="hl"><div><h1>Evidence akce: ' + esc(a.kapela) + ' · ' + dat(a.datum) + '</h1><div>' + esc(a.klub) + (a.zacatek ? ' · začátek ' + a.zacatek : '') + '</div></div><img src="img/etno_logo.png" alt="Etno Brno" style="height:34px;background:#568BAA;padding:3px 6px;border-radius:4px;-webkit-print-color-adjust:exact;print-color-adjust:exact"></div>' +
    '<div class="mut">Vytištěno ' + now.toLocaleDateString('cs-CZ') + ' ' + cas(now) + (E.konec ? ' · akce ukončena' : '') + '. ☑ = zapsáno v aplikaci, ☐ = zatím ne (dopište rukou).</div>';
  h += '<h3>Ceník (Kč)</h3><div style="width:65%">' + cenikTab() + '</div>';
  var L = E.lidi.slice().sort(function (x, y) { return (x.typ > y.typ ? -1 : x.typ < y.typ ? 1 : 0) || (x.naMiste - y.naMiste) || x.jmeno.localeCompare(y.jmeno, 'cs'); });
  h += '<h3>Rezervace a guest list</h3><table><tr><th></th><th>Jméno</th><th>Seznam</th><th class="n">Cena/os.</th><th class="n">Osob</th><th>+1</th><th class="n">Přišlo</th><th class="n">Vybráno</th><th>Čas</th><th>Poznámka</th></tr>' +
    L.map(function (p) { var c = cena(p.cenaId), r = p.prislo; return '<tr><td>' + ck(r) + '</td><td>' + esc(p.jmeno) + '</td><td>' + (p.typ === 'guest' ? 'guest list' : 'rezervace') + (p.naMiste ? ', dopsáno na místě' : '') + '</td><td class="n">' + c.cena + '</td><td class="n">' + p.osob + '</td><td>' + (p.plus1 ? (r ? (r.plus1 ? 'přišel' : 'ne') : 'smí') : '') + '</td><td class="n">' + (r ? r.osob + (r.plus1 ? 1 : 0) : '') + '</td><td class="n">' + (r ? r.castka : '') + '</td><td>' + (r ? cas(r.cas) : '') + '</td><td>' + esc(p.pozn || '') + '</td></tr>'; }).join('') +
    '<tr><td>☐</td><td style="height:17px"></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>'.repeat(4) + '</table>';
  var sk = {}; E.prodeje.forEach(function (x) { var c = x.cenaId ? cena(x.cenaId) : null, k = (c ? c.nazev : 'Jiná cena') + '|' + x.cena + '|' + (x.duvod || ''); if (!sk[k]) sk[k] = { n: c ? c.nazev : 'Jiná cena', c: x.cena, d: x.duvod, ks: 0 }; sk[k].ks += x.ks; });
  var rows = Object.keys(sk).map(function (k) { var x = sk[k]; return '<tr><td>' + esc(x.n) + '</td><td class="n">' + x.c + '</td><td>' + esc(x.d || '') + '</td><td class="n">' + x.ks + '</td><td class="n">' + x.c * x.ks + '</td></tr>'; }).join('');
  h += '<div class="two"><div><h3>Prodej na místě</h3><table><tr><th>Cena</th><th class="n">Kč</th><th>Důvod</th><th class="n">Ks</th><th class="n">Celkem</th></tr>' + (rows || '<tr><td colspan="5" class="mut">zatím nic</td></tr>') + '<tr><td colspan="5">Dopsáno rukou: <span class="ln">&nbsp;</span></td></tr></table>' +
    '<h3>Permanentky</h3><table><tr><td>Příchody na permanentku (v aplikaci)</td><td class="n"><b>' + E.permN + '</b></td></tr><tr><td colspan="2">Dopsáno rukou: <span class="ln">&nbsp;</span></td></tr></table></div>';
  h += '<div><h3>Vstupenky s kódem – odbaveno ' + E.kodyPouz + ' z ' + E.kodyCelkem + '</h3><div class="kody">' + E.kody.map(function (k) { return '<div>' + ck(k.pouzit) + ' ' + fmtKod(k.kod) + '</div>'; }).join('') + '</div></div></div>';
  var ma = (a.pocStav || 0) + s.hot;
  h += '<div class="two"><div><h3>Souhrn</h3><table><tr><td>V sále (zapsáno)</td><td class="n"><b>' + s.vSale + '</b></td></tr><tr><td>Plán (seznamy + vstupenky)</td><td class="n">' + plan() + '</td></tr>' +
    Object.keys(s.kat).map(function (k) { var x = s.kat[k]; return '<tr><td class="mut">' + esc(x.nazev) + '</td><td class="n mut">' + x.lidi + ' os. · ' + x.kc + ' Kč</td></tr>'; }).join('') + '</table></div>' +
    '<div><h3>Pokladna</h3><table><tr><td>Počáteční stav</td><td class="n">' + (a.pocStav ? a.pocStav + ' Kč' : '') + '</td></tr><tr><td>Tržba v hotovosti (zapsáno)</td><td class="n">' + s.hot + ' Kč</td></tr><tr><td><b>Má být v pokladně</b></td><td class="n"><b>' + ma + ' Kč</b></td></tr>' +
    (a.pokl ? '<tr><td>Skutečně v pokladně (' + esc(a.pokl.kdo) + ')</td><td class="n">' + a.pokl.castka + ' Kč</td></tr><tr><td>Rozdíl</td><td class="n">' + (a.pokl.castka - ma) + ' Kč</td></tr>' + (a.pokl.pozn ? '<tr><td colspan="2">' + esc(a.pokl.pozn) + '</td></tr>' : '')
      : '<tr><td>Skutečně v pokladně</td><td style="height:18px"></td></tr><tr><td>Rozdíl</td><td style="height:18px"></td></tr>') + '</table>' +
    (a.vy && VY.some(function (x) { return a.vy[x[0]] != null; }) || (a.vy && a.vy.pozn) ? '<h3>Další položky (zapsáno ručně, nepočítá se)</h3><table>' + VY.filter(function (x) { return a.vy[x[0]] != null; }).map(function (x) { return '<tr><td>' + x[1] + '</td><td class="n">' + (+a.vy[x[0]]) + ' Kč</td></tr>'; }).join('') + (a.vy.pozn ? '<tr><td colspan="2">' + esc(a.vy.pozn) + '</td></tr>' : '') + '</table>' : '') +
    '<p style="margin-top:16px">Podpis vchodař: <span class="ln">&nbsp;</span></p><p style="margin-top:16px">Podpis EtnoBrno: <span class="ln">&nbsp;</span></p></div></div>';
  return h;
}
function tisk() { $('print').innerHTML = evidence(); var t = document.title; document.title = (E.akce.datum || '').replace(/-/g, '') + '_ETNOBRNO_' + (E.akce.kapela || 'akce').replace(/\s+/g, '_') + '_evidence'; window.print(); document.title = t; }

/* =================== PŘEHLED PŘES VÍC AKCÍ (J18, Keksa 28. 11. 2026) =================== */
// Jen sčítá, co je zapsané: lidi, hotovost, uzávěrku a položky, které Jarmil zapsal ručně. Nic nedopočítává.
var PR = { rok: '', mes: '', klub: '', data: [] }, naPrehled = false;
async function renderPrehled() {
  E = null; naPrip = false; naPrehled = true; clearInterval(poll); poll = null;
  try {
    PR.data = await q(sb.from('akce').select('id,kapela,datum,klub,pokl_skutecne,vy_najem,vy_promo_fix,vy_promo_plus,vy_sms,vy_perm').order('datum', { ascending: false }));
    PREHLED = {}; (await q(sb.rpc('j_prehled'))).forEach(function (r) { PREHLED[r.akce_id] = r; });
  } catch (e) { return chyba(e); }
  kresliPrehled();
}
function prehledRadky() { return PR.data.filter(function (x) { return (!PR.rok || x.datum.slice(0, 4) === PR.rok) && (!PR.mes || +x.datum.slice(5, 7) === +PR.mes) && (!PR.klub || x.klub === PR.klub); }); }
var PR_SL = [['lidi', 'Lidí'], ['hot', 'Hotově'], ['skut', 'Skutečně v pokladně'], ['vy_najem', 'Nájem'], ['vy_promo_fix', 'Promo fix'], ['vy_promo_plus', 'Promo plus'], ['vy_sms', 'SMS tržba'], ['vy_perm', 'Permanentky (Kč)']];
function prehledHodnoty(x) { var s = PREHLED[x.id] || {}; return { lidi: +s.v_sale || 0, hot: +s.hotove || 0, skut: x.pokl_skutecne, vy_najem: x.vy_najem, vy_promo_fix: x.vy_promo_fix, vy_promo_plus: x.vy_promo_plus, vy_sms: x.vy_sms, vy_perm: x.vy_perm }; }
function kresliPrehled() {
  var roky = {}, kluby = {}; PR.data.forEach(function (x) { roky[x.datum.slice(0, 4)] = 1; if (x.klub) kluby[x.klub] = 1; });
  var opt = function (hod, sel, txt) { return '<option value="' + esc(hod) + '"' + (hod === sel ? ' selected' : '') + '>' + esc(txt) + '</option>'; };
  var M = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
  var L = prehledRadky(), sum = {};
  var tr = L.map(function (x) { var h = prehledHodnoty(x);
    PR_SL.forEach(function (c) { if (h[c[0]] != null) sum[c[0]] = (sum[c[0]] || 0) + +h[c[0]]; });
    return '<tr><td style="white-space:nowrap">' + dat(x.datum) + '</td><td><a href="#" onclick="naPrehled=false;otevriAkci(\'' + x.id + '\');return false">' + esc(x.kapela) + '</a><div class="mut">' + esc(x.klub) + '</div></td>' +
      PR_SL.map(function (c) { var v = h[c[0]]; return '<td class="n">' + (v == null ? '' : c[0] === 'lidi' ? v : kc(v)) + '</td>'; }).join('') + '</tr>'; }).join('');
  app('<header><button class="back" onclick="naPrehled=false;zpetNaSeznam()">‹ Všechny akce</button><h1>Přehled akcí</h1><p>Součty toho, co je v akcích zapsané. Nic se nedopočítává.</p></header><main>' +
    '<div class="card"><div class="row">' +
    '<select onchange="PR.rok=this.value;kresliPrehled()">' + opt('', PR.rok, 'všechny roky') + Object.keys(roky).sort().reverse().map(function (r) { return opt(r, PR.rok, r); }).join('') + '</select>' +
    '<select onchange="PR.mes=this.value;kresliPrehled()">' + opt('', PR.mes, 'všechny měsíce') + M.map(function (m, i) { return opt(String(i + 1), PR.mes, m); }).join('') + '</select>' +
    '<select onchange="PR.klub=this.value;kresliPrehled()">' + opt('', PR.klub, 'všechny kluby') + Object.keys(kluby).sort(function (a, b) { return a.localeCompare(b, 'cs'); }).map(function (k) { return opt(k, PR.klub, k); }).join('') + '</select>' +
    '<button class="btn sec" onclick="prehledCsv()">Stáhnout do Excelu</button></div></div>' +
    '<div class="card" style="overflow-x:auto"><h2>Akcí: ' + L.length + '</h2>' + (L.length ? '<table style="min-width:760px"><tr><th>Datum</th><th>Akce</th>' + PR_SL.map(function (c) { return '<th class="n">' + c[1] + '</th>'; }).join('') + '</tr>' + tr +
    '<tr><th></th><th>Celkem</th>' + PR_SL.map(function (c) { return '<th class="n">' + (sum[c[0]] == null ? '' : c[0] === 'lidi' ? sum[c[0]] : kc(sum[c[0]])) + '</th>'; }).join('') + '</tr></table>' : '<p class="mut">Žádná akce neodpovídá výběru.</p>') + '</div>' +
    '<p class="mut">Lidí a Hotově = zapsáno u vchodu (odbavení, prodej, vstupenky, permanentky). Ostatní sloupce = co je ručně zapsané ve Vyúčtování akce.</p></main>' + verze() + fab());
}
function prehledCsv() {
  var cis = function (v) { return v == null ? '' : String(+v).replace('.', ','); }, pole = function (s) { return '"' + String(s).replace(/"/g, '""') + '"'; };
  var r = [['Datum', 'Kapela', 'Klub'].concat(PR_SL.map(function (c) { return c[1]; })).map(pole).join(';')];
  prehledRadky().forEach(function (x) { var h = prehledHodnoty(x); r.push([pole(dat(x.datum)), pole(x.kapela), pole(x.klub)].concat(PR_SL.map(function (c) { return cis(h[c[0]]); })).join(';')); });
  var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + r.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = 'prehled_akci_' + dnesISO().replace(/-/g, '') + '.csv'; document.body.appendChild(a); a.click(); a.remove();
}

/* =================== PŘIPOMÍNKY K APLIKACI (zkušební provoz) =================== */
// Text se píše nebo diktuje do jednoho pole. Diktování = převod řeči na text v prohlížeči (Web Speech API), bez nahrávek na server.
var SR = window.SpeechRecognition || window.webkitSpeechRecognition, REC = null, PRIP = [], naPrip = false;
function fab() { return '<button class="fab" onclick="pripominka()" aria-label="Připomínka" title="Připomínka k aplikaci"><span>💬</span><span class="fab-tx"> Připomínka</span></button>'; }
function kdeJsem() {
  if (TOKEN) return 'Vchodař – ' + ({ seznam: 'Seznam', kod: 'Vstupenka', prodej: 'Prodej', cenik: 'Ceník' })[tabV];
  if (E) return 'Akce – ' + ({ akce: 'Akce', seznamy: 'Seznamy', kody: 'Vstupenky', vchodar: 'Vchodař', prubeh: 'Průběh', vyuct: 'Vyúčtování' })[tabJ];
  return naPrehled ? 'Přehled akcí' : 'Seznam akcí';
}
function pripominka() {
  // Zjednodušeno 28. 11. 2026 (Keksa „nechápu UI“): mikrofon nahoře přes celou šířku, místo v aplikaci se ukládá samo (jen informace).
  otevri('<h3>Připomínka k aplikaci</h3><p class="mut" style="margin-top:-6px">Co nefunguje nebo co chybí? Napište to do pole, nebo klepněte na mikrofon a řekněte to – text se zapíše sám.</p>' +
    '<button type="button" class="btn sec mic" id="pM" style="width:100%" onclick="diktuj()">🎤 Nadiktovat</button><div id="pI" class="mut" style="min-height:18px;margin:6px 0"></div>' +
    '<textarea id="pT" rows="6" maxlength="4000" placeholder="Např. Při načítání QR se nic nestalo… / Chtěl bych tady vidět…"></textarea>' +
    '<input type="hidden" id="pK" value="' + esc(kdeJsem()) + '"><p class="mut" style="margin:6px 0 10px">Připomínka se uloží i s tím, kde v aplikaci jste: <b>' + esc(kdeJsem()) + '</b></p>' +
    '<div class="row"><button class="btn" style="flex:1" onclick="ulozPripominku(this)">Odeslat připomínku</button><button class="btn sec" onclick="zavri()">Zpět</button></div>' +
    (TOKEN ? '' : '<p style="margin:12px 0 0"><a href="#" onclick="zavri();renderPripominky();return false">Zobrazit odeslané připomínky ›</a></p>'));
}
function stopDikt() { if (REC) { REC.onend = null; try { REC.stop(); } catch (e) { } REC = null; } var b = $('pM'); if (b) { b.textContent = '🎤 Nadiktovat'; b.classList.remove('nahrava'); } }
function diktuj() {
  var pole = $('pT'), btn = $('pM'), info = $('pI');
  if (!SR) { info.textContent = 'Tento prohlížeč diktování neumí – klepněte do pole a použijte mikrofon na klávesnici telefonu.'; return; }
  if (REC) { REC.stop(); return; }
  var zaklad = pole.value ? pole.value.replace(/\s*$/, ' ') : '', chybaDikt = false;
  REC = new SR(); REC.lang = 'cs-CZ'; REC.continuous = true; REC.interimResults = true;
  REC.onresult = function (e) {
    var hotovo = '', rozprac = '';
    for (var i = 0; i < e.results.length; i++) { if (e.results[i].isFinal) hotovo += e.results[i][0].transcript; else rozprac += e.results[i][0].transcript; }
    pole.value = zaklad + hotovo + rozprac;
  };
  REC.onerror = function (e) { chybaDikt = true; info.textContent = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'Povolte prosím mikrofon pro tuto stránku.' : e.error === 'no-speech' ? 'Nic nebylo slyšet – zkuste to znovu.' : 'Diktování se přerušilo (' + e.error + ').'; };
  REC.onend = function () { REC = null; btn.textContent = '🎤 Nadiktovat'; btn.classList.remove('nahrava'); if (!chybaDikt) info.textContent = pole.value.trim() ? 'Hotovo. Text v poli můžete opravit a pak odeslat.' : ''; };
  try { REC.start(); } catch (e) { REC = null; info.textContent = 'Diktování nejde spustit.'; return; }
  btn.textContent = '⏹ Zastavit diktování'; btn.classList.add('nahrava'); info.textContent = 'Poslouchám… mluvte česky, text se píše do pole níže.';
}
async function ulozPripominku(b) {
  var t = $('pT').value.trim(), k = $('pK').value.trim();
  if (!t) { toast('Napište nebo nadiktujte, co se děje.', true); return; }
  stopDikt(); b.disabled = true;
  try {
    if (TOKEN) await q(sb.rpc('v_pripominka', { p_token: TOKEN, p_kde: k, p_text: t }));
    else await q(sb.from('pripominka').insert({ kde: k, akce_id: E ? E.id : null, text: t }));
    zavri(); toast('Díky, připomínka je uložená.'); if (naPrip) renderPripominky();
  } catch (e) { b.disabled = false; chyba(e); }
}
async function renderPripominky() {
  E = null; naPrip = true; naPrehled = false; clearInterval(poll); poll = null;
  try { PRIP = await q(sb.from('pripominka').select('id,vytvoreno,autor,kde,text,vyreseno').order('vytvoreno', { ascending: false })); } catch (e) { return chyba(e); }
  var radek = function (p) {
    var d = new Date(p.vytvoreno);
    return '<div class="card' + (p.vyreseno ? ' hotovo' : '') + '"><div class="mut">' + d.toLocaleDateString('cs-CZ') + ' ' + cas(p.vytvoreno) + ' · ' + esc(p.autor || '?') + (p.kde ? ' · ' + esc(p.kde) : '') + '</div>' +
      '<div style="white-space:pre-wrap;margin:6px 0 8px">' + esc(p.text) + '</div>' +
      '<label class="mut"><input type="checkbox"' + (p.vyreseno ? ' checked' : '') + ' onchange="vyresit(\'' + p.id + '\',this.checked)"> vyřešeno</label></div>';
  };
  var ot = PRIP.filter(function (p) { return !p.vyreseno; }), hot = PRIP.filter(function (p) { return p.vyreseno; });
  app('<header><button class="back" onclick="zpetNaSeznam()">‹ Všechny akce</button><h1>Připomínky k aplikaci</h1><p>Co nefunguje, co chybí, nápady – vidí je správci aplikace</p></header><main>' +
    '<button class="btn big" onclick="pripominka()">+ Nová připomínka</button>' +
    '<h3 class="grp">Otevřené (' + ot.length + ')</h3>' + (ot.map(radek).join('') || '<p class="mut">Žádné.</p>') +
    (hot.length ? '<h3 class="grp">Vyřešené (' + hot.length + ')</h3>' + hot.map(radek).join('') : '') + '</main>' + verze());
}
async function vyresit(id, ano) { try { await q(sb.from('pripominka').update({ vyreseno: ano ? new Date().toISOString() : null }).eq('id', id)); renderPripominky(); } catch (e) { chyba(e); } }

/* =================== VCHODAŘ =================== */
function renderNeplatny() { clearInterval(poll); poll = null; stopCam(); app('<div class="blocked"><h2>Přístup není platný</h2><p class="mut">Akce skončila, nebo pořadatel přístup zrušil. Požádejte ho o nový QR kód.</p></div>' + verze()); }
async function vNacti() {
  var d = await q(sb.rpc('v_nacti', { p_token: TOKEN }));
  E = { akce: { kapela: d.akce.kapela, datum: d.akce.datum, klub: d.akce.klub, zacatek: (d.akce.zacatek || '').slice(0, 5), pocStav: +d.akce.poc_stav || 0, pokl: poklZDb(d.akce) }, naMisteId: d.akce.na_miste_cena_id, gratisId: d.akce.gratis_cena_id,
    ceny: d.ceny.map(function (c) { return { id: c.id, nazev: c.nazev, cena: +c.cena, druh: c.druh }; }), lidi: d.hoste.map(hostZDb), prodeje: d.prodeje.map(prodejZDb),
    permN: d.perm, kodyCelkem: d.kody_celkem, kodyPouz: d.kody_pouzite };
}
async function vStart() {
  try { await vNacti(); } catch (e) { return chyba(e); }
  renderV();
  poll = setInterval(function () { if (!modalOtevreny() && !stream && document.visibilityState === 'visible' && !(document.activeElement && document.activeElement.tagName === 'INPUT')) vNacti().then(renderV).catch(chyba); }, 15000);
}
async function vAkce(fn) { try { var r = await fn(); await vNacti(); renderV(); return r; } catch (e) { chyba(e); } }
function renderV() {
  var a = E.akce, s = soucty(), tabs = [['seznam', 'Seznam'], ['kod', 'Vstupenka'], ['prodej', 'Prodej'], ['cenik', 'Ceník']];
  var h = '<header><h1>' + esc(a.kapela) + '</h1><p>' + dat(a.datum) + ' · ' + esc(a.klub) + ' · v sále <b>' + s.vSale + '</b> · v pokladně <b>' + kc(a.pocStav + s.hot) + '</b></p></header><div class="rozc r4">' + tabs.map(function (t) { return '<button class="' + (tabV === t[0] ? 'on' : '') + '" onclick="stopCam();tabV=\'' + t[0] + '\';renderV();window.scrollTo(0,0)">' + t[1] + '</button>'; }).join('') + '</div><main>';
  h += ({ seznam: vSeznam, kod: vKod, prodej: vProdej, cenik: vCenik })[tabV]();
  app(h + '</main>' + verze() + fab());
  var f = $('hledej'); if (f && hled) { f.focus(); f.setSelectionRange(hled.length, hled.length); }
}
function vSeznam() {
  var L = E.lidi.filter(function (p) { return !hled || bez(p.jmeno).indexOf(bez(hled)) >= 0; });
  L.sort(function (a, b) { return (!!a.prislo - !!b.prislo) || a.jmeno.localeCompare(b.jmeno, 'cs'); });
  return '<input id="hledej" placeholder="Hledat jméno…" style="width:100%;font-size:17px;margin-bottom:10px" value="' + esc(hled) + '" oninput="hled=this.value;renderV()">' +
    L.map(function (p) { var c = cena(p.cenaId); return '<div class="person' + (p.prislo ? ' done' : '') + '" onclick="odbav(\'' + p.id + '\')"><div><div class="nm">' + esc(p.jmeno) + (p.plus1 ? ' <span class="tag">+1</span>' : '') + (p.naMiste ? ' <span class="tag new">dopsáno</span>' : '') + '</div><div class="sub">' + (p.typ === 'guest' ? 'Guest list' : 'Rezervace') + ' · ' + p.osob + ' os. · ' + (c.cena ? c.cena + ' Kč/os.' : 'zdarma') + (p.prislo ? ' · přišlo ' + (p.prislo.osob + (p.prislo.plus1 ? 1 : 0)) + ' v ' + cas(p.prislo.cas) : '') + '</div>' + (p.pozn ? '<div class="sub" style="color:#8a5a00">' + esc(p.pozn) + '</div>' : '') + '</div><div style="font-size:22px">' + (p.prislo ? '✓' : '›') + '</div></div>'; }).join('') +
    (L.length ? '' : '<p class="mut">Nikdo takový na seznamu není.</p>') +
    '<button class="btn sec big" style="margin-top:8px" onclick="novyHost()">+ Přidat hosta, který není na seznamu</button>';
}
function odbav(id) {
  var p = E.lidi.filter(function (x) { return x.id === id; })[0], c = cena(p.cenaId);
  dlg = { id: id, osob: p.prislo ? p.prislo.osob : p.osob, plus1: p.prislo ? p.prislo.plus1 : false };
  otevri('<h3>' + esc(p.jmeno) + '</h3><p class="mut">' + (p.typ === 'guest' ? 'Guest list – zdarma' : 'Rezervace – ' + c.cena + ' Kč za osobu') + (p.plus1 ? ' · smí mít doprovod +1' : '') + '</p>' +
    'Kolik jich přišlo:<div class="step"><button onclick="dlg.osob=Math.max(0,dlg.osob-1);prepocti()">−</button><b id="dO">' + dlg.osob + '</b><button onclick="dlg.osob=Math.min(99,dlg.osob+1);prepocti()">+</button><span class="mut">ze ' + p.osob + '</span></div>' +
    (p.plus1 ? '<label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" ' + (dlg.plus1 ? 'checked' : '') + ' onchange="dlg.plus1=this.checked" style="width:22px;height:22px"> Přišel i doprovod (+1)</label>' : '') +
    '<label class="f">Vybráno hotově (Kč)<input type="number" inputmode="numeric" min="0" id="dK" value="' + (p.prislo ? p.prislo.castka : dlg.osob * c.cena) + '"></label>' +
    '<label class="f">Poznámka<input id="dN" maxlength="500" value="' + esc(p.pozn || '') + '" placeholder="např. přišla na vstupenku od jiného hosta"></label>' +
    '<div class="row"><button class="btn" style="flex:1" onclick="potvrdOdbav(this)">Potvrdit vstup</button>' + (p.prislo ? '<button class="btn sec" onclick="zrusOdbav(this)">Vrátit</button>' : '') + '<button class="btn sec" onclick="zavri()">Zpět</button></div>');
}
function prepocti() { var p = E.lidi.filter(function (x) { return x.id === dlg.id; })[0]; $('dO').textContent = dlg.osob; $('dK').value = dlg.osob * cena(p.cenaId).cena; }
function potvrdOdbav(b) { b.disabled = true; var k = +$('dK').value || 0, n = $('dN').value.trim(); zavri(); hled = '';
  vAkce(function () { return q(sb.rpc('v_odbav', { p_token: TOKEN, p_host: dlg.id, p_osob: dlg.osob, p_plus1: !!dlg.plus1, p_castka: k, p_pozn: n })); }).then(function () { toast('Zapsáno.'); }); }
function zrusOdbav(b) { b.disabled = true; zavri(); vAkce(function () { return q(sb.rpc('v_odbav', { p_token: TOKEN, p_host: dlg.id, p_osob: 0, p_plus1: false, p_castka: 0, p_pozn: '' })); }); }
function novyHost() {
  otevri('<h3>Host navíc</h3><p class="mut">Pořadatel uvidí, že byl dopsán na místě.</p><label class="f">Jméno<input id="nJ" maxlength="120" value="' + esc(hled) + '"></label><label class="f">Počet osob<input id="nO" type="number" value="1" min="1" max="99"></label><label class="f">Cena za osobu' + cenaSelect(E.gratisId, 'nC') + '</label><label class="f">Kdo ho pustil / proč<input id="nN" maxlength="500" placeholder="např. EtnoBrno po telefonu"></label><div class="row"><button class="btn" style="flex:1" onclick="ulozHost(this)">Pustit dovnitř</button><button class="btn sec" onclick="zavri()">Zpět</button></div>');
}
function ulozHost(b) {
  var j = $('nJ').value.trim(); if (!j) { toast('Napište jméno.', true); return; }
  var o = Math.min(99, Math.max(1, +$('nO').value || 1)), c = $('nC').value, n = $('nN').value.trim(); b.disabled = true; zavri(); hled = '';
  vAkce(function () { return q(sb.rpc('v_host_novy', { p_token: TOKEN, p_jmeno: j, p_osob: o, p_cena: c, p_pozn: n })); }).then(function () { toast('Host zapsán.'); });
}
function vKod() {
  return '<div class="card"><button class="btn big" onclick="skenuj()">📷 Načíst QR kód</button><div id="cam"></div>' +
    '<p class="mut" style="text-align:center;margin:12px 0 6px">nebo zadejte číselný kód ze vstupenky</p><div class="row"><input id="kodIn" inputmode="numeric" placeholder="123-456-7" style="flex:1;font-size:20px;letter-spacing:1px" onkeydown="if(event.key===\'Enter\')over(this.value)"><button class="btn" onclick="over($(\'kodIn\').value)">Ověřit</button></div>' +
    '<div id="vysl">' + vysl + '</div><p class="mut" style="margin-top:10px">Odbaveno ' + E.kodyPouz + ' z ' + pl(E.kodyCelkem, 'vstupenky', 'vstupenek', 'vstupenek') + '.</p></div>' +
    '<div class="card"><h2>Permanentka</h2><p class="mut">Host ukáže permanentku – klepněte.</p><button class="btn big sec" onclick="permPrichod(this)">+1 příchod na permanentku <span class="mut">(' + E.permN + ')</span></button></div>';
}
var overuji = false, posledni = { kod: '', t: 0 };
async function over(v) {
  var d = digits(v); if (!d || overuji) return;
  if (d === posledni.kod && Date.now() - posledni.t < 4000) return; posledni = { kod: d, t: Date.now() };
  overuji = true; stopCam();
  try { var r = await q(sb.rpc('v_over_kod', { p_token: TOKEN, p_kod: d }));
    vysl = r.stav === 'platna' ? '<div class="result ok">✓ Platná vstupenka<small>' + fmtKod(d) + ' – pusťte dovnitř</small></div>'
      : r.stav === 'pouzita' ? '<div class="result war">! Už použitá<small>' + fmtKod(d) + ' prošla v ' + cas(r.cas) + '</small></div>'
      : '<div class="result err">✕ Neznámý kód<small>' + esc(fmtKod(d)) + ' – není mezi platnými vstupenkami</small></div>';
    if (navigator.vibrate) navigator.vibrate(r.stav === 'platna' ? 80 : [100, 60, 100]);
    await vNacti(); renderV();
  } catch (e) { chyba(e); } finally { overuji = false; }
}
function permPrichod(b) { b.disabled = true; vAkce(function () { return q(sb.rpc('v_perm', { p_token: TOKEN })); }).then(function () { vysl = '<div class="result ok">✓ Permanentka započtena<small>dnes už ' + E.permN + ' příchodů na permanentku</small></div>'; renderV(); }); }
var stream = null, raf = null;
function stopCam() { if (raf) { cancelAnimationFrame(raf); raf = null; } if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; } }
function skenuj() {
  var box = $('cam');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { box.innerHTML = '<div class="note">Kamera v tomto prohlížeči nejde. Zadejte číslo ručně.</div>'; return; }
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (s) {
    stream = s; box.innerHTML = '<div class="camwrap"><video id="vid" playsinline autoplay muted></video><canvas id="cv"></canvas></div><button class="btn sec" style="width:100%;margin-top:6px" onclick="stopCam();renderV()">Zavřít kameru</button>';
    var v = $('vid'), cv = $('cv'), cx = cv.getContext('2d', { willReadFrequently: true }); v.srcObject = s;
    (function krok() {
      if (!stream) return;
      if (v.readyState === v.HAVE_ENOUGH_DATA) {
        var w = v.videoWidth, h = v.videoHeight, sc = Math.min(1, 640 / Math.max(w, h)); cv.width = w * sc; cv.height = h * sc;
        cx.drawImage(v, 0, 0, cv.width, cv.height);
        var res = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
        if (res && res.data) { var m = res.data.match(/\d{3}-?\d{3}-?\d/) || res.data.match(/\d{4,20}/); over(m ? m[0] : res.data); return; }
      }
      raf = requestAnimationFrame(krok);
    })();
  }).catch(function () { box.innerHTML = '<div class="note">Kamera není dostupná (zamítnuté povolení). Povolte kameru v prohlížeči, nebo zadejte číslo ručně.</div>'; });
}
function vPokladna(s) {
  return '<div class="card"><h2>Pokladna</h2><table><tr><td>Počáteční stav</td><td class="n">' + kc(E.akce.pocStav) + '</td></tr><tr><td>Tržba v hotovosti (zapsáno)</td><td class="n">' + kc(s.hot) + '</td></tr><tr><td><b>Má být v pokladně</b></td><td class="n"><b>' + kc(E.akce.pocStav + s.hot) + '</b></td></tr></table>' +
    uzaverkaInfo(E.akce.pocStav + s.hot) + '<p class="mut" style="margin:10px 0 0">Na konci večera pokladnu přepočítejte a zapište skutečnou částku. Pořadatel uvidí rozdíl.</p>' + uzaverkaForm('vUzaverka') + '</div>';
}
function vUzaverka(b) { var v = uzaverkaHodnota(); if (v === null) return; var n = $('uN').value.trim(); b.disabled = true;
  vAkce(function () { return q(sb.rpc('v_uzaverka', { p_token: TOKEN, p_castka: v, p_pozn: n })); }).then(function () { toast('Pokladna uzavřena.'); }); }
function vProdej() {
  var vs = E.ceny.filter(function (c) { return c.druh === 'vstup' && c.cena > 0; }), pm = E.ceny.filter(function (c) { return c.druh === 'perm'; });
  var dnes = E.prodeje.reduce(function (a, x) { return a + x.ks; }, 0);
  var s = soucty(), h = vPokladna(s) + '<div class="card"><h2>Prodej na místě</h2><p class="mut">Klepněte na počet vstupenek, které člověk nebo skupina právě platí.</p>';
  vs.forEach(function (c) { h += '<div class="prc"><div class="prh"><b>' + esc(c.nazev) + '</b><span>' + c.cena + ' Kč / os.</span></div><div class="pr">' + [1, 2, 3, 4].map(function (n) { return '<button onclick="prodej(this,\'' + c.id + '\',' + n + ')"><b>' + n + '×</b><span>' + (c.cena * n) + ' Kč</span></button>'; }).join('') + '</div></div>'; });
  h += '<div class="pr" style="grid-template-columns:1fr;margin-top:6px"><button class="alt" onclick="jinaCena()"><b>Jiná cena</b><span>sleva, výjimka – s důvodem</span></button></div>';
  if (pm.length) h += '<h2 style="margin-top:16px">Prodej permanentky</h2>' + pm.map(function (c) { return '<div class="pr" style="grid-template-columns:1fr"><button onclick="prodej(this,\'' + c.id + '\',1)"><b>' + esc(c.nazev) + '</b><span>' + c.cena + ' Kč</span></button></div>'; }).join('');
  h += '</div><div class="card"><h2>Prodáno dnes: ' + pl(dnes, 'vstupenka', 'vstupenky', 'vstupenek') + '</h2>' + (E.prodeje.length ? '<table>' + E.prodeje.slice().reverse().map(function (x) { var c = x.cenaId ? cena(x.cenaId) : null; return '<tr><td class="mut" style="width:56px">' + cas(x.cas) + '</td><td>' + x.ks + '× ' + (c ? esc(c.nazev) + ' ' + x.cena + ' Kč' : x.cena + ' Kč – ' + esc(x.duvod)) + '</td><td class="n">' + kc(x.cena * x.ks) + '</td><td><button class="btn sm sec" onclick="smazProdej(\'' + x.id + '\')">×</button></td></tr>'; }).join('') + '</table>' : '<p class="mut">Zatím nic.</p>') + '</div>';
  return h;
}
function prodej(b, cid, ks) { var c = cena(cid); b.disabled = true; vAkce(function () { return q(sb.rpc('v_prodej', { p_token: TOKEN, p_cena: cid, p_ks: ks })); }).then(function () { toast('Zapsáno: ' + ks + '× ' + c.nazev + ' = ' + kc(c.cena * ks)); }); }
function smazProdej(id) { if (!confirm('Smazat tento prodej?')) return; vAkce(function () { return q(sb.rpc('v_prodej_smaz', { p_token: TOKEN, p_id: id })); }); }
function jinaCena() { otevri('<h3>Jiná cena</h3><label class="f">Cena za osobu (Kč)<input id="jC" type="number" inputmode="numeric" min="0"></label><label class="f">Počet osob<input id="jK" type="number" value="1" min="1" max="50"></label><label class="f">Důvod (povinný)<input id="jD" list="duvody" maxlength="200" placeholder="např. rodina kapely"><datalist id="duvody"><option>rodina kapely</option><option>sleva – student</option><option>domluveno s EtnoBrno</option><option>doprovod hosta z guest listu</option></datalist></label><div class="row"><button class="btn" style="flex:1" onclick="ulozJinou(this)">Uložit</button><button class="btn sec" onclick="zavri()">Zpět</button></div>'); }
function ulozJinou(b) {
  var cS = $('jC').value, c = +cS, k = Math.min(50, Math.max(1, +$('jK').value || 1)), d = $('jD').value.trim();
  if (cS === '' || isNaN(c) || c < 0) { toast('Napište cenu.', true); return; } if (!d) { toast('Napište důvod – pořadatel ho uvidí ve vyúčtování.', true); return; }
  b.disabled = true; zavri(); vAkce(function () { return q(sb.rpc('v_prodej_jina', { p_token: TOKEN, p_cena: c, p_ks: k, p_duvod: d })); }).then(function () { toast('Zapsáno: ' + k + '× ' + kc(c)); });
}
function vCenik() { return '<div class="card"><h2>Ceník (Kč)</h2>' + cenikTab() + '<p class="mut" style="margin-top:8px">Sloupec = kolik lidí platí najednou.</p></div>'; }

window.addEventListener('beforeprint', function () { if (E && !TOKEN) $('print').innerHTML = evidence(); });
start();
