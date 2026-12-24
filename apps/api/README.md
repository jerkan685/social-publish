# SocialPublish API (simulación local)

NestJS + TypeScript. Este proceso **no constituye una API de producción**. Escucha únicamente en 127.0.0.1, no usa OAuth, almacenamiento de video ni cuentas de redes. Los identificadores externos empiezan en SIMULATED-. El modo memoria sigue siendo el predeterminado; el modo PostgreSQL local conserva los resultados e idempotencia (ver [persistencia demo](../../docs/PERSISTENCE-DEMO.md)). No exponerlo en Internet.

```shell
npm ci
npm test
npm run build
npm start
```

Puerto predeterminado 3001. `GET /v1/health` devuelve modo simulation. `POST /v1/demo/publications` acepta únicamente cuentas ficticias inferidas de cada plataforma; requiere confirmación, fecha UTC y un header Idempotency-Key. TikTok devuelve draft_ready; las demás redes tienen estados simulados.

Ejemplo desde Node 24:

```js
const body = {
  assetId: 'demo-001', assetSha256: 'a'.repeat(64),
  confirmed: true, consentedAt: new Date().toISOString(),
  targets: [
    { platform: 'instagram', caption: 'Prueba' },
    { platform: 'facebook', caption: 'Prueba' },
    { platform: 'tiktok', caption: 'Prueba' }
  ]
};
const response = await fetch('http://127.0.0.1:3001/v1/demo/publications', {
  method: 'POST',
  headers: {'content-type':'application/json', 'idempotency-key':'demo-001'},
  body: JSON.stringify(body)
});
console.log(await response.json());
```

Consultar `GET /v1/demo/publications/{id}` o `GET /v1/demo/publications?limit=20` para listar resultados de simulación con cursor `nextCursor` (máximo 50, sin captions ni video). Error estable `{ error: { code, message, requestId } }`, sin contenido del proveedor ni stack trace. Sólo acepta Host local, sin cabeceras Origin ni Sec-Fetch-Site cross-site. Los POST requieren JSON UTF-8 sin compresión (máx. 32 KiB); formatos no soportados devuelven 415. Una confirmación nueva caduca a los 15 minutos en la demo; los replays exactos de una clave ya aceptada siguen siendo idempotentes. Esta ventana no reemplaza consentimiento autenticado de producción. El panel usa su demo local por defecto; la [demo conectada](../../docs/CONNECTED-DEMO.md) exige clave de servicio y ofrece acceso mediante Next.js. Próximo paso: sesión y workspace autorizado, Postgres durable productivo y adaptadores oficiales; el resultado de demo ya tiene persistencia opcional probada.
