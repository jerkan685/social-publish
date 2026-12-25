# TikTok OAuth: primer conector de servidor

Estado: **protocolos implementados y probados con credenciales sintéticas**, no está habilitado para cuentas reales. El modo OAuth sandbox local, la cola y el frontend existentes no realizan solicitudes a TikTok. No es una autorización de Login Kit/Content Posting API ni una prueba contra el proveedor.

## Contrato implementado (AUTH-03 / AUTH-04)

- `TikTokOAuthClient.authorization`: URL de Login Kit Web, callback estático HTTPS registrado, dos permisos del flujo de borradores (`user.info.basic`, `video.upload`), estado criptográfico suministrado por el servidor. Nunca incluye el secreto de la app.
- `completeTikTokCallback`: rechaza URL encoding corrupto, campos duplicados, código con error simultáneo o estado inválido. El consumidor suministrado comprueba y consume atómicamente el estado de una sola vez ligado a sesión, propietario, workspace, proveedor, redirect URI y TTL antes del intercambio cuando se usa el almacén durable descrito abajo. Se descarta la descripción remota de error. Los scopes que llegan en la URL no son evidencia de permisos efectivos.
- Exchange y refresh: POST de formulario a una URL fija oficial, sin redirects, con timeout y un límite de respuesta de 32 KiB. Validación estricta de la cuenta, tokens, tipos, permisos, duración y esquema. La expiración se calcula con la hora de inicio de la solicitud para no extender artificialmente su vida. El token retornado sustituye al anterior al hacer refresh; nunca se devuelve una credencial de otra cuenta.
- Revocación: el transporte envía el access token al endpoint oficial y reconoce únicamente la respuesta exitosa vacía o el objeto vacío.
- Error sanitizado: no devuelve body remoto, código, secreto ni tokens. Un timeout, respuesta ambigua, error de red, 429 o 5xx no se reintenta automáticamente. La rotación puede haberse producido aunque la respuesta no llegue; reutilizar el token viejo puede ser inseguro. Permisos insuficientes, grant rechazado o credencial expirada bloquean el acceso hasta resolver/reautorizar.
- `ProviderCredentialVault`: AES-256-GCM, nonce aleatorio de 96 bits, AAD que une proveedor, workspace, conexión, revisión y versión de clave. El ciphertext incluye access/refresh, cuenta, scopes y expiración. Rechaza filas trasplantadas, alteradas, versión desconocida y revisión incorrecta. Keyring separado de los tokens sintéticos, permite leer versión anterior y recifrar con versión activa. Ningún token o clave se debe registrar, exponer vía JSON HTTP, guardar en Git ni poner en un cliente web.

## Preparación en TikTok Developer Portal (manual, no realizada)

1. Registrar la app y añadir Login Kit Web y Content Posting API solo si el producto es elegible; leer las políticas y solicitar los permisos para el flujo de borrador. Direct Post público no forma parte de este conector.
2. Configurar el dominio HTTPS real y registrar exactamente `https://<dominio>/oauth/callback/tiktok`, sin query, fragmento ni redirección variable. La app necesita la URL de privacidad y tratamiento/borrado de datos apropiadas.
3. Obtener Client Key y Client Secret del portal. El secreto y el keyring deben quedar en el gestor de secretos del backend; no compartirlos en mensajes/capturas ni agregarlos a archivos versionados.
4. Antes de activar: implementar callback HTTPS real con sesión ligada, estado persistente de un solo uso (no reenviar al frontend los códigos), permisos y ownership efectivos. La cookie Strict del sandbox local no es una solución para el retorno OAuth cross-site. Diseñar el bridge de callback con cookies seguras y prueba real de redirect, sin relajar la autenticación general.
5. El almacén durable de abajo ya implementa estado de un solo uso, persistencia cifrada, refresh y revocación con fencing. Todavía requiere autenticación productiva, bridge de callback, auditoría sanitizada, política de retención/borrado, expediente de reconciliación, activación explícita y una UI que nunca exponga credenciales.
6. Solicitar revisión del producto y probar autorización y permisos con una cuenta de pruebas autorizada. Incluso con login válido no se permite deducir autorización para subir o publicar; la subida de borradores y la revisión de cada post son fases separadas.

## Pruebas

`npm run test:api` ejecuta los fixtures nuevos. Casos: malformaciones, scope parcial/excesivo/duplicado, expiraciones, rotación, cambio de cuenta, errores y body excesivo, timeout, redirección sin reenvío, callback concurrente (consumidor en memoria, complementado por la integración PostgreSQL de abajo), cifrado cruzado por tenant/revisión, tampering y retirada de clave. Tres pruebas usan HTTP real contra un servidor loopback desechable para verificar encoding, redirect y timeout durante body. Nunca llaman a un proveedor ni usan una cuenta real.

## Almacén durable (migración 005, sin rutas públicas)

`TikTokOAuthStore` añade tablas separadas de los datos de simulación, con una conexión y un flujo por workspace. Se prueba contra PostgreSQL real utilizando la identidad/sesión local existente, **no** autoriza ese modelo para producción pública. El almacén se construye expresamente; la app y la cola nunca lo instancian. No hay llamadas reales, credenciales reales ni nuevas variables de producción.

- `begin`: estado aleatorio de 256 bits, solo hash en la base, ligado a sesión/owner/workspace y huella de Client Key + redirect exacto obtenida directamente del contrato de configuración validado, sin analizar una URL generada ni incluir secretos; 5 min; reemplaza únicamente un flujo no reclamado.
- `callback`: consumo mediante claim atómico por fila antes del exchange; sesión y expiración verificadas por el reloj DB. Un lease de 30 s, UUID de fencing y segunda validación de sesión impiden el doble intercambio y persistencia tras logout. Logout no borra evidencia de exchange en vuelo. Un rechazo de consentimiento preserva la credencial anterior; cualquier resultado ambiguo bloquea la anterior si existía. Un intento sin conexión vigente no crea una credencial ficticia.
- `refreshIfDue`: renueva solo si quedan ≤60 s de access token; verifica configuración, identidad, vault y expiración del refresh. La revisión aumenta una unidad; reemplazo cifrado CAS por UUID de conexión/revisión/claim/lease. No mantiene lock durante red, tampoco repite automáticamente tras 429/timeout/pérdida de respuesta. Si el lease vence, queda incierto; ausencia de permiso/grant inválido requiere nueva autorización.
- `revoke`: necesita **intención explícita** de desvincular en el futuro endpoint. Claim separado del refresh/exchange, sin reintento automático; elimina ciphertext solo tras confirmación y fence vigente. Revocación incierta no se presenta como desvinculada ni reutiliza el token. Las vistas devuelven solamente proveedor y estado. No se incluye aún eliminación local separada ni conciliación de revocación remota.
- El claim protege el estado **local**, no puede cancelar una operación ya aceptada por el proveedor. Una reautorización explícita después de una incertidumbre requiere comprobar permisos vigentes nuevamente; una revocación tardía del mismo proveedor puede afectar la nueva autorización. Los resultados mock no prueban comportamiento remoto. Antes de permitir uso de credenciales en un worker se necesita coordinación de leases con envíos de contenido, preflight y verificación de estado remoto.
- Se conserva el ciphertext bloqueado para reconciliación; una política de retención/erasure, RLS, roles productivos y logs de auditoría sin secretos siguen fuera de este componente. La migración se aplica solo al abrir expresamente el repositorio; el demo y sus contenedores conservan su contrato.

`npm run test:tiktok:postgres`: base descartable `socialpublish_tiktok_test` con `SOCIAL_TIKTOK_TEST_DB_NAME`, usuario/puerto y archivo de contraseña de prueba como en CI. Los 16 casos ejercen un PostgreSQL 17 real, transportes sintéticos y dos pools independientes: aislamiento y replay, 16 callbacks concurrentes, refresh único frente a 12 contendientes, revocación, rechazo, timeout ambiguo, leasing, fencing y logout. Se mata un proceso con SIGKILL después de entrar al transporte simulado y se espera el vencimiento real de 30 s antes de verificar que no hay nuevo refresh. Ningún test toca TikTok ni utiliza credenciales externas.

## Referencias oficiales verificadas (24/12/2026)

- [Login Kit Web](https://developers.tiktok.com/docs/en/login-kit-web)
- [Intercambio del código](https://developers.tiktok.com/docs/en/oauth-get-a-user-access-token)
- [Renovación](https://developers.tiktok.com/docs/en/oauth-refresh-a-user-access-token)
- [Revocación](https://developers.tiktok.com/docs/en/oauth-revoke-a-user-access-token)
- [Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-overview)

La documentación con fechas de expiración puede cambiar; el parser usa la duración positiva devuelta por el servidor, con tope defensivo de 366 días; no presupone una ventana fija.
