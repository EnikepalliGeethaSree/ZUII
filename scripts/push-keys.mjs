/** Prints a new key pair for reminders. Paste both lines into your host's settings; the private one is secret. */
import * as webpush from 'web-push';
const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}`);
