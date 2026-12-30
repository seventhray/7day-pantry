# End-to-end encryption

A new household is encrypted from its first change on. This is how, what it promises and what it does not. "What was checked" at the end
says how far it has been tested, and by whom it has not been.

## What is promised

The server, its backups, Cloudflare and whoever runs them can't read a household's names, lists, items, notes, amounts, prices, purchases, stores, recipes, meals or receipts. Only the household's phones can. The server can't add a phone of its own, change what was written, or hand out keys.

Not promised:

- Who shares a household with whom (as random IDs), who is an admin, when and roughly how much a phone syncs.
- Anything from someone holding an unlocked phone.
- That the server passes everything on. It can withhold changes, or keep two phones apart for as long as it passes nothing between them. Nothing in the app shows it.
- That it keeps everyone in. It can shut a phone out, or tell the others that someone left. It can't let anyone in.
- Two of them together: someone who left, and the server. What the person had, they have. They can also deceive a phone that has not heard yet that the person is out, for as long as the server keeps it from hearing.
- The app itself. It is a web page the server hands out, and an operator who changed that page could take the keys of whoever opens it. An installed app, published code and an outside review narrow that. They do not come with this.
- What was written before a household moved over, until the old database and its backups are gone ("Moving a household over", step 5).

A household that loses every phone and every recovery code has lost its data. Nobody can reset it.

## The shape

1. **The rules run on the phones.** The household's rules (what adding, merging, checking off, pricing, renaming do) are the server module's reducers, `server/src`. A phone runs those very files over a small in-memory database (`shared/local-db.ts`), so there is one set of rules. The screens keep reading what they read today: the module's views, computed on the phone.
2. **The server keeps an ordered log it can't read.** A change is `{ reducer, args }`, as it waits in the outbox. The phone signs it, locks it and sends it. The server gives it the household's next number and its own time, and passes it on. Every phone applies the same changes in the same order with the same rules, so all come to the same state.
3. **Snapshots keep the log short.** Now and then a phone locks its whole state, in pieces, and hands in the pieces that changed. Changes up to the snapshot before it are then dropped. A new phone, or one long away, takes the snapshot and the changes after it.
4. **The outbox holds a change until this phone has applied it** from the log, not until the server took it. Only then is it known whether the rules refused it.

### What makes every phone come out the same

- Rows are gone through in the order of their primary keys, always. Counters for made-up IDs are part of the state.
- The time a rule sees is the server's stamp on the change. Before each change, what time alone does is done as of that stamp (bought items leave after a day).
- A **rules number** says which rules a state was made with. A build with a higher number first hands in a snapshot marked with it; the server then takes nothing from older builds, and a phone on one stops and asks to be restarted. So no phone ever replays a change under rules it was not made with, and an old version can't write over what it doesn't know. A test pins the outcome of a fixed log: if that moves, the rules number has to. Coming in is apart from this: the change that puts a new device on the list goes under the rules the household is on, or a recovery code would be refused after an update when no other device is there to hand in the new snapshot. A device that comes in after a new key, and has nothing yet, waits for the first snapshot under that key.
- Each change carries the number its sender had reached, and there the **chain** (a hash of the log so far) and the **digest** (a hash of the state).

### When something does not match

| What a phone sees | What it does |
|---|---|
| Same chain, other digest: a fault in the app | Builds the state anew from the snapshot and the log, once for each snapshot, and takes that. Reports it. |
| Other chain, or the server's last number is behind its own: the server went back to an older copy | Adds the changes it did not know to its own state, hands that in as a new snapshot under a new log and a new key, and says so. |
| Another phone has put the household back like that | Takes it, whatever it has itself, and sends again what that one lacked, in the order it was made: first who is out, then its own changes and those of others who may not be here to do it. Each change counts once, by its ID. |
| The phone that put it back is not on this one's list | Puts its own state in the place of that one. Those who are on the list take it, and send what is missing. |
| A newer key, and no box with it for this phone | Says that the others don't have it on their list any more. Its changes wait until it is invited again. |
| A change that doesn't open, is signed by nobody it knows, or was locked with a key that is no longer in use | Passes over it, as every phone does, and says so |
| A stamp earlier than the last one, or more than a day ahead | Stops, and says so |
| A key epoch it has no key for | Waits for its key. It does not count as up to date. |
| Snapshot older than what it has, or not under a key that follows from its own | Never loads it |

So after a server is put back from a backup, whichever phone comes first, what any phone of the household has is there in the end. A phone keeps its last 500 changes for this, whichever log they are of, and the log's hash at each, by which it is known where two logs went apart.

Two limits. Who joined after the backup was made is unknown to the server then, and has to be invited again. And a change that only phones have which are out by then is lost with them.

`tests/keeper.test.ts` goes through these cases one by one. Besides, the cases were made at random: four or five phones on a bad line, closed at any moment, people taken out and let in, and a real server put back from real copies of its files two or three times in twenty seconds. Of 227 such runs, 226 came out the same on every phone, or apart only by those two limits or for someone who was just joining, who is told to ask for a new invite. One gave no result, and did not do so again.

### The log on the server

| Table | Holds |
|---|---|
| `sealed_home` | household: random public ID, log ID, rules number, key epoch, last number, last stamp, snapshot number and manifest, bytes used |
| `sealed_change` | household, number, change ID, sender, epoch, stamp, chain, box |
| `sealed_part` | household, random part ID, epoch, box: a piece of a snapshot; the manifest is one of them |
| `sealed_key` | household, epoch, for which phone, box: the key ring locked for one phone |
| `sealed_invite` | hash of the lookup, household, box, until when |
| `sealed_recovery` | account, hash of the lookup, box |
| `sealed_link` | account, hash of the lookup, box, until when: a code for another device |

`household`, `member`, `account`, `membership`, `device`, `household_state` stay, with every name empty. A snapshot is taken in one step that checks it is based on the current one and that every piece is there.

## From one household into another

A person can be in one household. Someone who opens an invite while in another is asked, and then goes over in one step (`switchSealed`): the server takes the invite, ends or leaves the old household and lets the device into the new one, or does none of it.

- **The keys of both are on the device before the call** (`me.next`). Only a clear refusal by the server counts as "it did not happen". After a lost answer, a closed app or a second tab, the server's own list says in which household the device is, and the device goes on from there.
- **Someone who was alone keeps a copy of the old household on the device** (`list:…:behind`) until the new one has let the device in. It can fail to: its key may change at that very moment. Then the app offers to restore the copy, as a new household, or to delete it.
- A database that could not be cleared is noted and cleared the next time anything is written or the app starts.

## Keys

All of it from `@noble/ciphers`, `@noble/curves` and `@noble/hashes`: small, audited (Cure53, 2024), and synchronous, which the state needs. No primitive of our own.

- **Household key:** 32 random bytes for each epoch, made on a phone. The **key ring** is the keys still needed: for the snapshot and the changes after it. HKDF-SHA256 makes one key for each use from an epoch's key.
- **Lock:** XChaCha20-Poly1305 with a random 24-byte nonce. Bound to it: version, use, household's public ID, epoch, and the change ID or part ID. Text is compressed, then padded: to 512 bytes at least, above that by Padmé (at most 12% more).
- **A phone's keys:** an X25519 pair to lock things to it, an Ed25519 pair to sign with. The private halves never leave it.
- **Signed changes.** Every change is signed inside its box. Who wrote it comes from the signature, never from the server's column.
- **Locking to a phone or a recovery code:** X25519 with a one-time key, HKDF-SHA256, XChaCha20-Poly1305, bound to household, epoch and both public keys.

### Who belongs is in the encrypted state

The list of phones (whose, and their public keys) and of recovery keys is part of the state. A phone gets on it only by a change that is signed by the phone itself and vouched for:

- the first phone, in an empty household;
- by an invite: signed with a key made from the invite's code, whose public half an earlier change put in the state. Only for a new person;
- by a recovery code: the same way, only for that person;
- by a code from another device of theirs: the same way, only for that person, once and for ten minutes.

### New keys

A new epoch is a change like any other, locked with the old key and signed. It says the epoch, a hash of the new key, and who is out. A phone takes a new key only if its hash is the one in that change, so the server can't make one. It counts only as the very next change after what its maker had seen, so nobody slips onto the list of phones in between. From then on nothing from an older epoch counts. The new ring is locked to every phone and recovery key left on the list. The change, the boxes and the removal reach the server in one call, so there is no moment when someone is out and the key is old.

**Each key vouches for the next.** A phone that was away can't read the changes that made the newer keys, and anyone could have put a ring in the box for it: the server knows where the boxes go. So each new key comes with a link: its hash, signed with a pair that only the key before it gives. A phone follows the links from the key it has, and takes nothing that does not follow. (Found by trying: before, the server could hand a phone that had been away a household of its own making.)

**A snapshot counts only under a key that follows.** It is locked with the newest key, or it is the very one the last link vouches for, since the change of the key comes before the first snapshot under it. The phone that makes a new key makes that snapshot right after. The list in a snapshot has a hash of every part.

There are new keys when someone is taken out or leaves, when an invite ends, and when a recovery code was used. An invite that is open ends with the key when someone was taken out or left, since they know its code. After a recovery code was used it goes on under the new key, with the same code and the same end (whoever had been sent it was told that it had expired). The change that brings the new key says so itself, so nobody can leave or be taken out in between and still get in by it. The server drops the invite's box with the old key; an admin's device that had seen the box there hands in a new one. An invite the server never had is not handed in: a member who is no admin could have made it. An admin who opens the invite screen gets a new code in its place. Until a device that may hand the box in is open, the invite's link says that it has expired. The admin's phone does it for a removal; for the rest, the next phone online.

### Joining

An invite is a code of 20 characters (100 random bits), in a link or a QR code after `#`, which browsers never send to a server, or typed. (The browser that opens the link keeps it in its history, as any link. The code works for a day at most.) From it come a lookup, which the server gets, and two keys, which it doesn't: one opens the box with the ring, the other vouches for the new phone. The box also says the number and epoch the inviter had reached, so a server can't hand the newcomer an old state. It works for 24 hours, or until it is turned off; that the server deletes the box then is its word, which is why new keys follow.

On an iPhone the installed app has storage of its own. A page opened from an invite there uses a manifest without a start address, so that the page's own address, code and all, is what gets installed. Everywhere else the start address stays `/` and the code leaves the address at once: an installed app's address reaches Google on Android.

### Recovery codes

24 characters, made on the phone, for one person; the older ones had 20, so the app can tell them apart. The server keeps a hash of the lookup, the ring's box, and an anchor: which key there was when the code was made, locked with the code itself. The ring's box is made anew with every new key, by phones that know only the code's public half; it counts if its key follows from the anchor. Using a code signs a new phone in to that person's account. A lost answer costs nothing: the code still opens the box.

A code goes on working after its use, as a new one to save after every sign-in is a nuisance. The rules still end it with the new phone's first change, so that households on older versions of the app come out the same. The new phone knows the code, so it puts it back at once, from the day it was made (`Keeper.renew`). It keeps the code until then, and tries again at the next start if it was cut off. It leaves alone a new code the person has made since. What this costs: whoever else has seen the code can use it until its owner deletes it under More, Household. The owner's other phones say that there was a new sign-in, and removing a phone there says to delete the code too.

The app presses for one, but not before there is something to lose: starting or joining goes straight to the list. Until a code is saved a line stays above the tabs and marks More, and once the household has three items, recipes or meals it says in full what is at stake. Only a household that was put back, whose old code is over, shows a new code first. Saved means shown and confirmed by typing its last four characters.

Where the browser lets a page offer it (Chrome, Edge and Samsung Internet), the code can go to its password manager, and come back from there when signing in. That is the person's own choice, and the browser's or its maker's to keep.

#### A passkey in place of a code

Where the browser says that it can (`extension:prf`), the app offers a passkey instead of a code to write down. The password manager gives this site a secret of 32 bytes for it (WebAuthn's PRF extension). HKDF-SHA256 makes the 24 characters of a recovery code from that secret (`passkeyCode` in `shared/seal.ts`), and from there on it is a recovery code: the server, the rules and the other devices know of nothing else. The server is told nothing of a passkey, neither its ID nor its public key. It checks no signature of one: whoever can open the box with the keys is let in, as with any code.

- It never locks the household's data. That is locked with the household's key, which every device has. A lost passkey costs one way back in, like a lost code.
- It counts once it has been used. Right after it is made, the app asks the password manager for the secret again, as a new device would, and saves the code only then. A password manager that keeps passkeys but gives no secret shows itself that way, and a code is offered.
- There is one for each person, as there is one recovery code: a new code or passkey ends the one before. A passkey is made for the household's public ID and the person's number, so a password manager puts a new one in the place of the old.
- The salt in `web/src/passkeys.ts` and the derivation in `shared/seal.ts` must never change. `tests/passkey.test.ts` holds the derivation to a fixed result.
- Whoever can use the person's password manager can sign in as them. A passkey belongs to one address, so another website can't ask for it.

The Android app lets its page use passkeys from version 1.2.0 on. Android checks that the app and the address belong together (`get_login_creds` in `web/public/.well-known/assetlinks.json`), so somebody's own server needs an app and a file of its own for it.

### Another device of the same person

A person's phone lets in a browser, a tablet or a second phone of theirs, without using up the recovery code. It makes a code like an invite's, 20 characters, for ten minutes and one device. The change that announces it puts only the code's public half in the state, not the code: the others of the household must not be able to sign in as that person. The new device's first change is signed with the code's other half, names the person, and counts once. The recovery code, the invite and the key stay as they are.

The server had a box with the key, locked with the code, as for an invite. So a new key follows, an hour after the code has ended; while an invite is out, the key that follows that one does for both, so that adding a device does not end the invite.

A device can sign out by itself: it deletes what it has, its line leaves the list of phones, and the next phone online makes a new key. Only if its person has another on the household's own list, as the next change after what it has seen. The server's list is not enough: it may have a device that used a code and never got in, and the one signing out could be the last that can read the household. 

When a server is put back from a backup, a code used since is there again. The phone that saw it used takes out whichever device came in by it a second time.

### No codes to compare

Household had two codes for two people to compare: one for who has the key, one for the changes the server gave each of them. They were taken out: most people wouldn't know what to do with them. What they could have shown is a server that keeps two phones apart. A device that nobody in the household let in can't get in either way.

### A phone that is out, and a server that forgot

The server tells a phone when it was taken out or its household deleted. The phone then says so, and deletes what it has when the person continues. When the server lists the phone nowhere and gives no reason, it has lost something: the phone keeps everything, and offers to put the household back as a new one, into which the others are invited again. A server that lies can make a phone ask. It can't empty one.

A phone without a key (its storage was cleared, or it was not ready when the household moved) can take itself out. That takes out this phone alone: the person's others stay, and their recovery code with them.

### When the admins are gone

If no admin has been active for 30 days (kept as a day, not a time), any member can claim to be one. The admins there were stay admins, and for 30 days only they can demote or remove each other: neither the new one nor anyone the new one promotes. Someone who has not been here since days are kept counts from the first day someone else is. Everyone sees that it happened. Roles are kept by the server, and so is who may take whom out: a phone takes a new key only from a change the server marks as one, with the people it let go for it. A role never opens a key.

## Moving a household over

1. This version of the app, still on readable data, has every phone make its keys and register the public halves.
2. An admin turns encryption on. The app lists the phones that get the key, by person, and those not ready yet. The household takes no changes for the few minutes it lasts. The phone fetches every row, makes the household key, compares what every screen would show with what the server shows, and hands in a snapshot and the ring locked for each phone. A phone whose own key the server does not have can't do it: the household would have nobody.
3. The server switches the household over and deletes its readable rows in the same transaction, old recovery and join codes with them. Of a code from before, a phone sends only the SHA-256 hash: what someone types may be the start of a code that opens an encrypted household. (Twelve characters of one are too many to guess from a hash for most, not for everyone. Once the last household has moved, the box for such codes can go.)
4. The other phones find the household moved and the ring waiting. Changes made meanwhile are sent the new way. A phone on an older version is refused with an error that makes it keep its changes and try again, and shows one list, called "Close the app and open it again"; what is typed there counts once it does. A phone that was not ready keeps its waiting changes until it is let back in.
5. **The database keeps its history on disk, and so do backups:** 7daypantry.com keeps nightly copies for 14 days, and monthly ones for up to about seven months. (It also makes its database anew every month: DESIGN.md, What the server learns about people.) When every household has moved, a new database is started with only the account and sealed tables, and the old folder and the backups of it are deleted. The promise holds from then on for what was written before.

A phone that has once held a household's key never again sends that household's changes the readable way, whatever the server says. New households start encrypted.

## What still reaches the server in words, only when asked for

- **A receipt line the device can't name:** the printed words, the product number, and the store if it is a known chain. No account, device,
  household or sign-in goes along. Only while the setting is on: from
  the start on devices new since 1.2.0, and off on older ones until turned on. The server's language model suggests a name, and the server keeps the
  line and the name for up to 12 months.
- **A receipt line whose name someone corrects:** the printed words, the product number, the new name, and the store if it is a known chain. No account, device or household goes along, and no sign-in. On after the app has said so, until turned off. The server sees the address it comes from, as with everything, and keeps none. DESIGN.md, Receipts, has the rest.
- **The prices on a confirmed receipt:** for each product line the printed words, the product number, the name, the price, the currency, the chain and the month. Off until turned on. Each line goes by itself at a random time within two days, with no account, device, household or sign-in, and only from a known chain. The server sees the address it comes from, as with everything, and keeps none. DESIGN.md, Receipts, has the rest.
- **A photo or picture the phone can't read:** asked each time. The household's currency goes along, and nothing else.
- **Product search:** the item's name, never its note, and the store's website. **Recipe and product links:** the address, whose page the server opens for its recipe or its price. The server fetches because phones may not. Lookups are kept in memory, not on disk.
- **Calendar link:** a calendar needs a readable file. Off until turned on, and the switch is in the encrypted state; then the phone that changes the plan hands in its days and names.
- **Feedback and error reports:** what they say today. No error text names an item.

Files and pasted text are read on the phone.

## What was checked

- `npm run test:home` runs the same random changes through the rules on a device and through the real server, and compares.
- `npm run test:keeper`: snapshots, new keys, recovery, a server that went back to a backup, one that lies.
- `npm run test:sealed`: the app on top of it, with several devices.
- `npm run test:leak` uses the app with made-up words everywhere, and searches everything devices send and the server stores for them.
- `npm run test:fresh`: a new database after households have moved, without the old one's history.

Language models reviewed the design and the code several times. What they found was mended, each with a test. **Nobody who does this for a
living has reviewed it.** The libraries for the cryptography have been audited; how they are used here has not.
