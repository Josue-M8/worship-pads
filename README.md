# Worship Pads

App Android para tocar pads de acompañamiento, batería y sonidos de ambiente desde el celular.

## Qué tiene
- Pads por tono, con seis timbres y acorde mayor o menor.
- 84 sonidos sintetizados por código, organizados en bancos de 12.
- Pads propios: cada uno acepta un audio del celular.

## Tecnologías
JavaScript, Web Audio, IndexedDB y Capacitor 8.

## Cómo compilarla
```
npm install
npx cap sync android
cd android
./gradlew assembleDebug
```
La app web está en `www/`: `sounds.js` (sonidos), `audio.js` (motor) y `app.js` (interfaz).
