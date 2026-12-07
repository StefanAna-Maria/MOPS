# Aplicația din cloud (fără laptop pornit)

Serverul rulează pe Vercel (`https://mops-server-nu.vercel.app`). Ca să nu mai trebuiască nici `npx expo start` pe laptop, codul aplicației se urcă pe serverele Expo (EAS):

| Telefon | Cum se folosește | Cost |
|---|---|---|
| **Android** | Aplicație instalată (APK), făcută cu **EAS Build** | Gratuit |
| **iPhone** | În **Expo Go**, care descarcă aplicația din cloud (**EAS Update**) | Gratuit |

Pe iPhone nu se poate instala o aplicație proprie fără Apple Developer Program (plătit anual), de aceea iPhone-ul folosește Expo Go.

> ⚠️ **Scanarea bonurilor nu merge pe Vercel**: modelul OCR (llama.cpp) rulează doar pe laptop. Contul, cheltuielile manuale și statisticile merg. Pentru scanare folosiți serverul local (`docs/SETUP.md`).

---

## 1. Configurarea, o singură dată (o face o singură persoană)

Ideal o face cine deține repo-ul, ca proiectul Expo să fie al echipei.

1. Fă-ți cont gratuit pe https://expo.dev. Opțional: creează o **organizație** (Account → Organizations) și adaugă colegii în ea. **Pe iPhone e obligatoriu**: Expo Go deschide proiectul doar pentru conturile care au acces la el.
2. Din folderul `mobile`:
   ```bash
   npx eas-cli login
   npx eas-cli init
   npx eas-cli update:configure
   ```
   - `init` creează proiectul pe expo.dev și adaugă în `app.json` `extra.eas.projectId` și `owner` (alege organizația, dacă ai făcut una).
   - `update:configure` adaugă în `app.json` adresa pentru update-uri (`updates.url`).
3. Fă commit cu modificările din `app.json`, ca toată echipa să folosească același proiect.

## 2. Android: aplicația instalată (APK)

Din `mobile`:

```bash
npm run cloud:build:android
```

La prima rulare te întreabă dacă să genereze cheia de semnare Android: răspunde **Yes**. Build-ul durează 10–20 de minute (plus coadă pe planul gratuit). La final primești un link; îl deschizi pe telefon, descarci APK-ul și îl instalezi (Android cere permisiunea „instalare din surse necunoscute”).

APK-ul folosește serverul de pe Vercel (adresa e în `mobile/eas.json`).

**Când e nevoie de un APK nou:** doar când se adaugă un pachet nativ (ceva instalat cu `npx expo install` care ține de telefon: cameră, notificări etc.) sau când se schimbă versiunea Expo SDK. Pentru restul modificărilor ajunge un update (pasul 3).

## 3. Publicarea unei versiuni noi (update)

După ce modificările au ajuns în `main`, din `mobile`:

```bash
npm run cloud:update -- --message "Ce s-a schimbat"
```

Scriptul publică mereu cu adresa serverului de pe Vercel, indiferent ce e în `.env.local`-ul tău. Android descarcă update-ul la următoarea pornire a aplicației (îl aplică la pornirea de după), iar pe iPhone se deschide direct versiunea nouă.

## 4. iPhone: deschiderea în Expo Go

1. Instalează **Expo Go** din App Store și loghează-te în el cu contul tău Expo (cel adăugat în organizația proiectului).
2. Pe https://expo.dev deschide proiectul → **Updates** → ultimul update de pe `preview` → **Preview**, și scanează codul QR cu camera telefonului.

Proiectul apare apoi în Expo Go, fără laptop pornit.

## 5. Ce NU face asta

- Nu schimbă nimic la lucrul de zi cu zi: `npx expo start` merge la fel ca înainte (cu serverul local sau, prin `mobile/.env.local`, cu Vercel).
- Nu publică singur: un update ajunge pe telefoane doar când cineva rulează `npm run cloud:update`.

## 6. Cum se dă înapoi

- **În cod:** totul e în `mobile/eas.json`, `mobile/scripts/publish-update.mjs`, câteva rânduri din `mobile/app.json` (`runtimeVersion`, `ios.bundleIdentifier`, `android.package`, iar după pasul 1 `extra.eas`, `owner`, `updates`) și pachetul `expo-updates`. Un `git revert` le scoate.
- **Un update greșit:** se publică altul peste el, sau din expo.dev → Updates se revine la cel anterior.
- **În cloud:** proiectul se șterge din expo.dev → Project settings.
