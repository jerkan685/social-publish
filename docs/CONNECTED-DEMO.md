# Demo conectada: Next.js, NestJS y PostgreSQL

La demo local del navegador sigue siendo el modo predeterminado. Esta opción adicional conecta el compositor y el historial del frontend con la API real de simulación. No habilita OAuth, subidas de video, publicación en redes ni métricas reales. Tampoco implementa usuarios, contraseñas o aislamiento multiusuario: el único workspace es `local-demo`. **Nunca exponer este stack a Internet.**

## Docker Compose local

Requiere Docker Compose 2.24.4+ y un directorio privado de secretos fuera de Git. Generar cada secreto una sola vez si todavía no existe; no sobrescribir la contraseña de una base existente.

```sh
mkdir -m 700 -p .local-secrets
test -f .local-secrets/demo-db-password || (umask 077; openssl rand -hex 32 > .local-secrets/demo-db-password)
test -f .local-secrets/demo-api-key || (umask 077; openssl rand -hex 32 > .local-secrets/demo-api-key)
chmod 444 .local-secrets/demo-db-password .local-secrets/demo-api-key
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml up --build -d --wait
```

Abrir http://127.0.0.1:3000. Los archivos de secretos deben ser legibles por el UID no-root de los contenedores, pero su directorio padre debe ser privado. En Windows, aplicar ACL equivalentes. La variable `SOCIAL_WEB_PORT` cambia únicamente el puerto local del frontend. Para detener sin borrar historial:

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml down
```

En el modo conectado el navegador solo habla con Next.js, que valida Host local, Origin exacto en POST, Fetch Metadata, tamaño máximo y rutas permitidas. Next solo conecta a destino fijo (API local 127.0.0.1:3001 o DNS de servicio api:3001), no reenvía headers arbitrarios y no sigue redirecciones. El secreto de servicio se lee de un archivo montado y nunca se envía al navegador. Nest exige el secreto salvo el GET local de salud. API y DB no publican puertos; el frontend no pertenece a la red interna de datos; la DB no pertenece a la red de gateway. Este secreto no sustituye autenticación de usuarios.

Para pruebas de desarrollo sin Docker, arrancar la API en localhost:3001 y Next con `SOCIAL_DEMO_GATEWAY_MODE=local` y `SOCIAL_DEMO_KEY_FILE` apuntando al mismo archivo local de 64 hexadecimales aleatorios; configurar PostgreSQL según [persistencia](PERSISTENCE-DEMO.md) si se desea durabilidad. La memoria temporal no garantiza recuperación después de reiniciar procesos. No usar credenciales de proveedores en esta demo.

## Contrato y UX

- Modo predeterminado: `GET /api/demo/connection` devuelve `{mode:"local_simulation",connected:false}`. Modo conectado: devuelve `connected_demo` y confirma tanto salud como lectura autenticada; un fallo muestra aviso, no cambia a simulación del navegador.
- `POST /api/demo/publications`: el navegador calcula SHA-256 de bytes del archivo (máximo 100 MiB), genera identificadores independientes, conserva el consentimiento explícito, los tres textos por destino y una clave de idempotencia. No envía el nombre del archivo ni los bytes del video. La API solo guarda datos agregados y huella de solicitud, no el contenido ni captions. Límite JSON 32 KiB.
- Un timeout/resultado malformado mantiene snapshot y clave en memoria; reintento manual usa la solicitud idéntica. No hay reenvío automático. No cerrar la pestaña si el resultado es incierto: el snapshot no se guarda en localStorage. Consultar primero historial del servidor. Una respuesta inequívoca de rechazo preserva el formulario para una nueva confirmación.
- `GET /api/demo/publications?limit=20&cursor=...`: lista del backend, paginación de cursor y actualización manual. No mezcla ni limpia historial del navegador. `GET /api/demo/publications/:id` solo acepta UUID y devuelve el resultado simulado. Las respuestas se reconstruyen mediante un decoder estricto, sin campos extra ni errores crudos.
- TikTok sigue siendo borrador simulado; los otros estados compatibles son confirmaciones simuladas de Instagram/Facebook. Los escenarios artificiales de rechazo parcial e incierto permanecen en el modo navegador. El panel de métricas no presenta datos inventados del servidor.

## QA

`npm run test:all`, `npm run test:browser` y `npm run test:connected` (tras build de API/web y Chromium/FFmpeg). La suite conectada arranca Next y Nest de verdad y usa un video sintético local; verifica pérdida de respuesta tras commit, replay idéntico, huella, historial entre navegadores, caída de backend, límites y seguridad. La prueba opcional Docker ejecuta PostgreSQL, verifica segmentos/redes/secretos y repite la solicitud después de reiniciar los tres contenedores. No llama a ninguna red social.

Antes de ampliar a producción: autenticación y sesiones, autorización por workspace, CSRF ligado a sesión, TLS y cabeceras CSP con nonce, límites por usuario, almacenamiento privado de medios, trabajador duradero y OAuth oficial separado por proveedor.
