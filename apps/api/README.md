# SocialPublish API (simulación local)

NestJS + TypeScript. Este proceso **no constituye una API de producción**. Escucha únicamente en 127.0.0.1, no usa OAuth, Postgres, almacenamiento de video ni cuentas de redes. Los identificadores externos empiezan en SIMULATED-; todos los datos se pierden al reiniciar. No exponerlo en Internet.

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

Consultar `GET /v1/demo/publications/{id}`. Error estable `{ error: { code, message, requestId } }`, sin contenido del proveedor ni stack trace. No acepta CORS cross-origin ni cuerpos superiores a 32 KiB. Estas rutas no se conectan al panel todavía; este usa su propia demo local. Próximo paso: reemplazar ambos simuladores por flujo integrado autenticado con contratos, Postgres durable y adaptadores oficiales.
