# TikTok OAuth: primer conector de servidor

Estado: **protocolos implementados y probados con credenciales sintéticas**, no está habilitado para cuentas reales. El modo OAuth sandbox local, la cola y el frontend existentes no realizan solicitudes a TikTok. No es una autorización de Login Kit/Content Posting API ni una prueba contra el proveedor.

## Contrato implementado (AUTH-03 / AUTH-04)

- `TikTokOAuthClient.authorization`: URL de Login Kit Web, callback estático HTTPS registrado, dos permisos del flujo de borradores (`user.info.basic`, `video.upload`), estado criptográfico suministrado por el servidor. Nunca incluye el secreto de la app.
- `completeTikTokCallback`: rechaza URL encoding corrupto, campos duplicados, código con error simultáneo o estado inválido. El consumidor suministrado **debe** comprobar y consumir atómicamente el estado de una sola vez ligado a sesión, propietario, workspace, proveedor, redirect URI y TTL antes del intercambio. Se descarta la descripción remota de error. Los scopes que llegan en la URL no son evidencia de permisos efectivos.
- Exchange y refresh: POST de formulario a una URL fija oficial, sin redirects, con timeout y un límite de respuesta de 32 KiB. Validación estricta de la cuenta, tokens, tipos, permisos, duración y esquema. La expiración se calcula con la hora de inicio de la solicitud para no extender artificialmente su vida. El token retornado sustituye al anterior al hacer refresh; nunca se devuelve una credencial de otra cuenta.
- Revocación: el transporte envía el access token al endpoint oficial y reconoce únicamente la respuesta exitosa vacía o el objeto vacío.
- Error sanitizado: no devuelve body remoto, código, secreto ni tokens. Un timeout, respuesta ambigua, error de red, 429 o 5xx no se reintenta automáticamente. La rotación puede haberse producido aunque la respuesta no llegue; reutilizar el token viejo puede ser inseguro. Permisos insuficientes, grant rechazado o credencial expirada bloquean el acceso hasta resolver/reautorizar.
- `ProviderCredentialVault`: AES-256-GCM, nonce aleatorio de 96 bits, AAD que une proveedor, workspace, conexión, revisión y versión de clave. El ciphertext incluye access/refresh, cuenta, scopes y expiración. Rechaza filas trasplantadas, alteradas, versión desconocida y revisión incorrecta. Keyring separado de los tokens sintéticos, permite leer versión anterior y recifrar con versión activa. Ningún token o clave se debe registrar, exponer vía JSON HTTP, guardar en Git ni poner en un cliente web.

## Preparación en TikTok Developer Portal (manual, no realizada)

1. Registrar la app y añadir Login Kit Web y Content Posting API solo si el producto es elegible; leer las políticas y solicitar los permisos para el flujo de borrador. Direct Post público no forma parte de este conector.
2. Configurar el dominio HTTPS real y registrar exactamente `https://<dominio>/oauth/callback/tiktok`, sin query, fragmento ni redirección variable. La app necesita la URL de privacidad y tratamiento/borrado de datos apropiadas.
3. Obtener Client Key y Client Secret del portal. El secreto y el keyring deben quedar en el gestor de secretos del backend; no compartirlos en mensajes/capturas ni agregarlos a archivos versionados.
4. Antes de activar: implementar callback HTTPS real con sesión ligada, estado persistente de un solo uso (no reenviar al frontend los códigos), permisos y ownership efectivos. La cookie Strict del sandbox local no es una solución para el retorno OAuth cross-site. Diseñar el bridge de callback con cookies seguras y prueba real de redirect, sin relajar la autenticación general.
5. Persistir la credencial cifrada separadamente del sandbox, y usar un protocolo duradero de claim/lease y compare-and-swap para refresh, desconexión y rotación. No mantener locks de PostgreSQL durante llamadas externas; ante crash/timeout tras una rotación marcar resultado incierto y exigir reconciliación/reautorización. Se necesita auditoría sanitizada y una política de retención/borrado. Solo después podrá cablearse la UI y habilitarse el proveedor.
6. Solicitar revisión del producto y probar autorización y permisos con una cuenta de pruebas autorizada. Incluso con login válido no se permite deducir autorización para subir o publicar; la subida de borradores y la revisión de cada post son fases separadas.

## Pruebas

`npm run test:api` ejecuta los fixtures nuevos. Casos: malformaciones, scope parcial/excesivo/duplicado, expiraciones, rotación, cambio de cuenta, errores y body excesivo, timeout, redirección sin reenvío, callback concurrente (consumidor en memoria simulado, **no prueba de consumo PostgreSQL real**), cifrado cruzado por tenant/revisión, tampering y retirada de clave. Tres pruebas usan HTTP real contra un servidor loopback desechable para verificar encoding, redirect y timeout durante body. Nunca llaman a un proveedor ni usan una cuenta real.

## Referencias oficiales verificadas (24/12/2026)

- [Login Kit Web](https://developers.tiktok.com/docs/en/login-kit-web)
- [Intercambio del código](https://developers.tiktok.com/docs/en/oauth-get-a-user-access-token)
- [Renovación](https://developers.tiktok.com/docs/en/oauth-refresh-a-user-access-token)
- [Revocación](https://developers.tiktok.com/docs/en/oauth-revoke-a-user-access-token)
- [Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-overview)

La documentación con fechas de expiración puede cambiar; el parser usa la duración positiva devuelta por el servidor, con tope defensivo de 366 días; no presupone una ventana fija.
