// Sends a push notification to every registered device. Run by GitHub Actions when public/update.json changes.
import fs from 'fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (!sa.project_id) { console.error('Missing FIREBASE_SERVICE_ACCOUNT secret'); process.exit(1); }

const cfg = JSON.parse(fs.readFileSync('public/firebase-applet-config.json', 'utf8'));
const upd = JSON.parse(fs.readFileSync('public/update.json', 'utf8'));
const siteUrl = process.env.SITE_URL || '';

const app = initializeApp({ credential: cert(sa) });
const db = getFirestore(app, cfg.firestoreDatabaseId);
const snap = await db.collection('pushTokens').get();
const tokens = snap.docs.map((d) => ({ id: d.id, token: d.data().token })).filter((t) => t.token);
console.log(`Sending v${upd.version} to ${tokens.length} device(s)`);

const body = (upd.notes && upd.notes[0]) ? upd.notes.slice(0, 2).join(' • ') : 'A new version is available.';
let ok = 0, dead = [];
for (let i = 0; i < tokens.length; i += 500) {
  const chunk = tokens.slice(i, i + 500);
  const res = await getMessaging(app).sendEachForMulticast({
    tokens: chunk.map((t) => t.token),
    notification: { title: upd.title || `Update v${upd.version} available`, body },
    data: { version: String(upd.version) },
    webpush: siteUrl ? { fcmOptions: { link: siteUrl } } : undefined
  });
  res.responses.forEach((r, j) => {
    if (r.success) ok++;
    else if (/registration-token-not-registered|invalid-argument|invalid-registration-token/.test(r.error?.code || '')) dead.push(chunk[j].id);
  });
}
for (const id of dead) await db.collection('pushTokens').doc(id).delete();
console.log(`Delivered: ${ok}, removed dead tokens: ${dead.length}`);
