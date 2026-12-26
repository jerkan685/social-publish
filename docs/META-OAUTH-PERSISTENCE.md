# Conexiones independientes de Instagram y Facebook

Estado: protocolos oficiales verificados documentalmente, persistencia y rutas HTTPS probadas con fixtures y PostgreSQL/Chromium reales. El bootstrap demo no construye ni habilita los conectores. No implica una aplicación revisada por Meta, una cuenta real conectada o capacidad de publicar.

## Dos conexiones, dos autorizaciones

- [Instagram Login](INSTAGRAM-OAUTH-CONNECTOR.md): requiere profesional, usa su Instagram App ID y permisos `instagram_business_basic`, `instagram_business_content_publish`. Intercambia grant corto a largo y verifica identidad profesional; renovación solo con token vigente y de edad mínima de 24 h. No depende de una Page. No se confirmó revocación remota específica de Instagram.
- [Facebook Pages](FACEBOOK-OAUTH-CONNECTOR.md): Graph v27, permisos `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`; verifica app/user/permission proof y cambia el token corto a uno largo, conserva intersección de restricciones. Selección explícita de Page administrada que permita crear contenido. No se aceptan cuentas personales ni se autoelige Page. El token de Page se inspecciona; incluso los valores de expiración cero quedan limitados por el grant de usuario. No supone que la autorización es indefinida ni que la revisión de la app se completó.

## Migración 007 y aislamiento

`MetaOAuthStore` crea únicamente sus tablas `sp_provider_meta_flows`, `sp_provider_meta_connections`, `sp_provider_facebook_selections` tras las migraciones base/autenticación. No modifica 005 ni 006, ni los datos de sandbox o TikTok. Los clientes pueden configurarse de manera independiente; un proveedor no configurado no admite operaciones.

- Un flujo y una conexión por workspace **y provider**, con FK compuesta al owner. State y ticket de retorno aleatorios 256 bits, hash en DB, ligados a sesión actual, huella de configuración validada y expiración 5 min. Claim atómico antes de exchange; locks cortos por workspace/provider y fence de UUID/lease (75 s) al persistir. No logs ni códigos crudos ni tokens de sesión en callbacks. La sesión se vuelve a comprobar antes de conservar el grant; una caída/resultado ambiguo no recicla la autorización. Si la respuesta llega después del lease, se rechaza. Esta es protección local, no un mecanismo para cancelar una mutación ya efectuada por el proveedor.
- `MetaCredentialVault` usa AES-256-GCM con nonce de 96 bits y keyring externo versionado separado de TikTok y sandbox. AAD incluye propósito (`instagram_connection`, `facebook_grant`, `facebook_page`), workspace, conexión, revisión, huella de app y versión de clave. Rechaza ciphertext de otra cuenta/purpose/app/revisión. Los modelos de UI solo reciben IDs y estado; nombre opcional seguro y sin secretos.
- El grant de usuario Facebook se guarda cifrado temporalmente 5 min, ligado a la sesión original. Se deshabilita la conexión previa durante la selección. Consultar las páginas devuelve únicamente nombre/ID; seleccionar revalida grant y tareas actuales, verifica la Page a través de Graph y persiste **solo** el token elegido. Se descarta el grant temporal y no se guardan tokens de otras Pages. Una Page no elegible no consume la selección válida; no se permite el cambio de sesión, conexiones cruzadas ni la reutilización tras expiración. Una selección incierta o lease vencido bloquea el grant; no hay retry automático.
- Renovación Instagram bajo claim de conexión, revisión CAS y ventana conservadora de 7 días, se revalida la misma cuenta y permisos previamente concedidos. Revocación/timeout/grant inválido deja el estado bloqueado; no reintentar automáticamente. No hay renovación manual de Facebook que simule un SDK; requiere reconexión al expirar. La [programación autónoma](OAUTH-RENEWAL.md) se habilita explícitamente en el servidor HTTPS.
- `disconnectLocal` borra exclusivamente la credencial local de esa red si no tiene claim activo y devuelve `remoteRevoked:false`; no induce al usuario a creer que se revocó en Meta. El producto debe ofrecer revocación remota conforme a la API y consentimiento antes de activación general. Las operaciones de publicación no están conectadas.

## Retornos HTTPS y pantallas por plataforma

`createMetaHttpsServer` requiere TLS 1.2+, hostname exacto de configuración y que cada red habilitada registre su propio callback. Puede iniciar solo Instagram o solo Facebook en el mismo origen configurado; no acepta proxies que simulen HTTPS con cabeceras de forwarding. En despliegue terminar TLS en este listener o usar upstream HTTPS autenticado y conservar Host. Configurar el dominio, secretos, emisor de sesión productivo, TLS y política de red/logs; **no** exponer el auth demo a Internet.

| Rutas por red | Comportamiento |
| --- | --- |
| `GET /oauth/instagram/connect`, `GET /oauth/facebook/connect` | Pantallas autenticadas y estados independientes; Facebook muestra lista de Page habilitada y exige seleccionar una. |
| `POST /oauth/{provider}/begin` | Origin del mismo sitio, cookie Strict, workspace visto y validado; 303 al destino oficial, código/secretos no van al cliente. |
| `GET /oauth/callback/{provider}` | Navegación top-level HTTPS; ticket Lax distinto por red (`__Host-sp-instagram-return`/`__Host-sp-facebook-return`), Secure/HttpOnly y 5 min. No se usa la cookie general en el retorno cross-site, solo el ticket one-time ligado a la sesión. |
| `GET /oauth/{provider}/result?result=returned` o `retry` | Landing neutra sin query/code/state originales y sin referrer, link para verificar estado desde el mismo sitio. |
| `GET /oauth/{provider}/status` | Vista autenticada segura, sin credentials. |
| `POST /oauth/facebook/select` | Page ID elegido explícitamente, sesión y workspace verificados. |
| `POST /oauth/{provider}/disconnect` | Confirmación explícita de eliminación **local**, sin afirmar revocación remota. |

El emisor de sesión del futuro despliegue debe emitir `__Host-sp-session; Secure; HttpOnly; SameSite=Strict; Path=/` y revocar la sesión anterior tras cambio de cuenta/logout. La página incluye CSP restrictiva, HSTS y no-store. El resultado y el callback usan no-referrer; el formulario limpio usa same-origin para conservar Origin. Los nombres remotos se escapan al renderizar, IDs y campos de formularios se validan estrictamente, y los errores muestran códigos fijos. Los GET oficiales server-to-server de Meta llevan secretos/tokens en URLs: no registrar URL, query, cookies, cuerpos, Location ni headers de OAuth, ni en proxy ni en trazas.

## QA ejecutable

- `npm run test:meta:postgres` usa una base desechable `socialpublish_meta_test`, `SOCIAL_META_TEST_DB_NAME` y variables estándar de la base de QA. 16 pruebas de integración PostgreSQL 17.12 y TLS real con CA efímera: callbacks concurrentes y cruzados, aislamiento, vault, vencimiento, logout, refresh, elección de página, HTML malicioso y CSRF.
- `npm run test:meta:browser` usa una segunda base desechable `socialpublish_meta_https_browser_test`, Chromium real y dos sitios HTTPS loopback con proxy **solo de prueba**. Abre ambas autorizaciones en la misma sesión; se prueba que viajan tickets Lax independientes y que en retorno cross-site no viaja Strict. Antes de elegir la Page no existe credencial de publicación. Se comprueba la cuenta Instagram intacta al conectar Facebook. El proveedor es un fixture, ningún acceso externo.
- Las 37 pruebas de protocolo nuevas ejercen los clientes de Instagram y Facebook directamente con transporte sintético, restricciones, fallos y validación de cuentas/tokens. No son llamadas a Meta.

## Pendiente para producción

Montaje unificado con el dashboard y autenticación productiva (issuer de cookie, alta/recuperación de cuenta, limitación compartida, verificación de correo, roles/RLS según alcance), secretos y dominio HTTPS, revisión de app/Advanced Access y pruebas con cuentas autorizadas. Implementar revocación remota correcta y eventos, workers de envío y reconciliación, API de métricas, validación final de publicación y almacenamiento productivo. No confundir conectores OAuth probados con un producto ya habilitado por Meta.

### Public configuration identity
The binding uses the exact provider, numeric app ID and canonical public HTTPS hostname (the callback path is fixed by provider). It is not a password hash; no client secret or token enters this value. Secret rotation preserves the binding; changing provider, app ID or registered host invalidates it. The unpublished migration 007 uses this identity directly while one-time state, session and return-ticket digests remain SHA-256.
