# SocialPublish Studio — frontend de demostración

Frontend Next.js 16.5.3, React 19.3.1 y TypeScript estricto. Panel responsive en español, compositor, revisión explícita, historial local y vista de conexiones. El modo demo **no conecta cuentas, no sube archivos ni publica en redes**: los videos se leen y previsualizan mediante URLs de objeto locales; los resultados por plataforma son simulados. El historial guarda metadatos y textos de la simulación en el almacenamiento de este navegador (máximo 50 entradas); se puede eliminar desde la interfaz. No guardar contenido confidencial en esta demo. El historial sincroniza pestañas del mismo origen mediante eventos de almacenamiento y Web Locks cuando están disponibles; sin Web Locks es best effort. Un fallo de lectura/escritura muestra aviso y conserva los cambios sólo en memoria de la pestaña. Los resultados sin confirmar se presentan como inciertos sin reenviarlos.

## Ejecutar

Desde `apps/web`:

```bash
npm ci
npm run dev
```

Abre http://localhost:3000. La primera visita muestra la guía de bienvenida: cuatro pasos, preferencias de las tres redes separadas, progreso local persistido, salto y reapertura. No conecta cuentas reales. Volver desde la guía no elimina el borrador actual. Para probar la compilación de producción:

```bash
npm run build
npm run start
```

## Pruebas

Node.js 24 ejecuta directamente las pruebas TypeScript de validación y estados.

```bash
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Los recorridos de navegador requieren FFmpeg en PATH, Chromium de Playwright (o una instalación local compatible con `CHROMIUM_PATH`) y disponibilidad del puerto local 4317. Crean un MP4 sintético silencioso temporal, ejecutan Next compilado y bloquean solicitudes ajenas a la URL del servidor local. Para capturas PNG de compositor e historial, definir `SOCIAL_SCREENSHOTS` a una carpeta local existente o creable; no se versionan capturas ni videos. En Linux, por ejemplo:

```bash
CHROMIUM_PATH=/usr/bin/chromium SOCIAL_SCREENSHOTS=/tmp/socialpublish-shots npm run test:browser
```

## Alcance y riesgos

- Validación de demostración, no requisitos oficiales por plataforma: MP4/MOV/M4V/WebM, hasta 100 MB y 3 min. Solo archivos con metadatos decodificables en el navegador. Un backend futuro debe verificar bytes, codecs, duración, tamaño y permisos sin confiar en la validación de cliente.
- General y variaciones por destino; el límite de texto común de 2200 unidades UTF-16 es exclusivo de esta demo, no garantía de aceptación de los conectores.
- TikTok se simula exclusivamente como borrador, nunca como publicación pública. No solicita OAuth ni promete elegibilidad. Instagram y Facebook simulan resultados de Reels.
- Revisión explícita antes de crear un lote; los destinos conservan su texto y modo al confirmar.
- Tres escenarios de prueba: éxito, rechazo recuperable de Facebook, resultado incierto de Instagram. Reintento solo del destino rechazado; cero reintentos de resultados confirmados o inciertos. Si la página se recarga con un resultado pendiente, se marca incierto. Esto demuestra comportamiento de interfaz, no semántica de entrega remota.
- Todo el estado simulado usa funciones puras de `lib/demo.ts`. No utiliza todavía el API NestJS ni el dominio del repositorio como fuente de verdad; integración posterior contra contratos reales, estados remotos verificados, autenticación y persistencia en servidor. No usar este almacenamiento local para sesiones ni tokens.

## Demo conectada opcional

Ver [guía de demo conectada](../../docs/CONNECTED-DEMO.md). El historial del servidor no se mezcla con el historial local; la clave de servicio no llega al navegador. Ejecutar `npm run test:connected` después del build de ambas aplicaciones para verificar el flujo Next/Nest con Playwright. No implica autorización de usuarios ni publicación en redes.
