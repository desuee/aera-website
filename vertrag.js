/* Kündigen (§ 312k BGB) und Widerrufen (§ 356a BGB): Erklärung senden, Eingang mit Datum und Uhrzeit zeigen und zum Speichern anbieten */
(function () {
  var f = document.getElementById('vf'); if (!f) return; var kind = f.dataset.kind, g = document.getElementById('grund');
  if (g) f.addEventListener('change', function () { g.hidden = f.art.value !== 'außerordentlich'; });
  AS.form('vf', '/api/vertrag', function (f, l) {
    var en = l === 'en'; if (!f.name.value.trim() || !f.order.value.trim() || !AS.mailOk(f.email.value)) return en ? 'Please fill in your name, a valid email address and the contract.' : 'Bitte trag Name, gültige E-Mail und den Vertrag ein.';
    var d = { kind: kind, name: f.name.value, email: f.email.value, order: f.order.value };
    if (kind === 'kuendigung') { d.art = f.art.value; d.reason = d.art === 'ordentlich' ? '' : f.reason.value; d.end = f.end.value; if (d.art !== 'ordentlich' && !d.reason.trim()) return en ? 'Please state the reason for a cancellation with immediate effect.' : 'Bitte nenn den Grund für die außerordentliche Kündigung.'; }
    return d;
  }, function (f, j, say, l) {
    var en = l === 'en', box = document.createElement('div'), p = document.createElement('p'), a = document.createElement('a');
    p.textContent = (en ? 'Received on ' : 'Eingegangen am ') + j.at + '. ' + (j.mailed ? (en ? 'The confirmation is on its way to your inbox.' : 'Die Bestätigung ist per E-Mail unterwegs.') : (en ? 'Please save the confirmation, the email could not be sent.' : 'Bitte speichere die Bestätigung, die E-Mail ließ sich nicht senden.'));
    a.href = URL.createObjectURL(new Blob([j.text], { type: 'text/plain;charset=utf-8' })); a.download = (kind === 'widerruf' ? 'Widerruf' : 'Kuendigung') + ' AERA Studios Germany.txt'; a.textContent = en ? 'Save confirmation as a file' : 'Bestätigung als Datei speichern';
    box.appendChild(p); box.appendChild(a); f.reset(); if (g) g.hidden = true; say(box, 'ok');
  });
})();
