# Sandbox de conexiones OAuth

La demo autenticada puede activar un flujo **completamente sintético**, separado por Instagram, Facebook y TikTok. La intención es validar el ciclo de vida y sus invariantes antes de tener aplicaciones aprobadas, callbacks HTTPS y cuentas reales. No pide contraseñas de redes, no usa tokens de proveedor y no envía solicitudes externas. Tampoco habilita publicaciones reales ni cambia el compositor de simulación.

## Activar

Preparar los secretos de [autenticación local](AUTH-DEMO.md) y un tercer secreto independiente de 32 bytes aleatorios para cifrar las credenciales de prueba:

```sh
test -f .local-secrets/demo-oauth-vault-key || (umask 077; openssl rand -hex 32 > .local-secrets/demo-oauth-vault-key)
chmod 444 .local-secrets/demo-oauth-vault-key
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml up --build -d --wait
```

Proteger el directorio padre (modo 700/ACL de usuario). La clave de cifrado está montada exclusivamente en la API. No reemplazarla con conexiones existentes: una clave distinta marca sus resultados como reconexión requerida. La futura rotación de claves versionadas es un trabajo de producción. Solo localhost.

Entrar a **Cuentas → Simular conexión** de una plataforma. Aceptar permisos de prueba, denegar o desmarcar un permiso para ensayar el resultado. Reautorizar y desconectar son operaciones locales; la desconexión elimina exclusivamente los datos de prueba de esa plataforma, no revoca una cuenta externa.

## Contrato y seguridad comprobable

1. El servidor autentica sesión y propietario, compara workspace de la vista y crea estado aleatorio de 256 bits. Guarda solamente SHA-256 del estado, proveedor, sesión, propietario/workspace y expiración de 5 minutos. Un nuevo intento reemplaza el anterior para esa plataforma.
2. La finalización hace un DELETE RETURNING transaccional ligado a identidad, sesión y proveedor; estado vencido, repetido, ajeno o reemplazado falla. Denegación/permiso parcial consume el estado sin crear conexión ni afectar otros destinos. Dos callbacks concurrentes no pueden aplicar dos cambios.
3. La credencial generada es **sintética**. Se cifra AES-256-GCM con nonce independiente de 96 bits, tag 128 bits y AAD de versión/workspace/proveedor/identificador. El JSON solo proyecta estados y permisos; nunca retorna tokens ni ciphertext. Clave montada únicamente en API.
4. Cambiar de cuenta/pestaña impide operaciones del workspace anterior. Logout elimina estados asociados a la sesión. Desconectar elimina conexión y estado pendiente de la plataforma, no el resto.
5. Los errores se normalizan y las respuestas tienen no-store. Si se pierde respuesta, actualizar conexiones para comprobar estado; no se intenta reconectar automáticamente.

Migración 003 con checksum, FK de workspace/propietario y sesión. Un workspace solo puede tener una conexión y un intento pendiente por red.

## Ruta oficial futura

| Proveedor | Autorización oficial a preparar | Scopes mínimos del primer flujo |
|---|---|---|
| Instagram profesional, Instagram Login | https://www.instagram.com/oauth/authorize | `instagram_business_basic`, `instagram_business_content_publish` |
| Página Facebook, Facebook Login | https://www.facebook.com/v27.0/dialog/oauth | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` |
| TikTok Login Kit Web, borradores | https://www.tiktok.com/v2/auth/authorize/ | `user.info.basic`, `video.upload` |

El contrato tipado construye URLs de autorización con callback HTTPS exacto por red y estado de prueba, **no las navega**. Versiones/scopes deben confirmarse para la aplicación registrada; no se ha implementado todavía intercambio real de code/token, verificación de permisos concedidos en provider, Facebook Page discovery, refresh/revocación real ni callback HTTPS público. Para TikTok Direct Post se requiere autorización y auditoría independiente; no pedir `video.publish` en este primer flujo de borrador. No usar tokens de una red para otra. La PKCE se debe usar cuando la variante oficial la exija/soporte; no inventar parámetros para una modalidad que no los documenta.

- [Instagram Login y publicación](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing/)
- [Meta Graph API](https://developers.facebook.com/docs/graph-api/get-started/)
- [TikTok Login Kit Web](https://developers.tiktok.com/docs/en/login-kit-web)
- [TikTok gestión de tokens](https://developers.tiktok.com/docs/en/login-kit-manage-user-access-tokens)
- [TikTok Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-overview)

Antes de una prueba real: configuración y aprobación de cada app, dominio/redirect registrado, TLS, cookie Secure, callback OAuth con controles de sesión adecuados para navegación externa, rate limiting compartido, verificación de scopes y cuentas oficiales, cifrado/tratamiento de tokens reales, revisión de condiciones y consentimiento explícito. No exponer este sandbox.

## QA

`npm run test:oauth:postgres` y `npm run test:oauth:browser` contra base desechable `socialpublish_oauth_test`. Pruebas de estado, dos workspaces, distintas plataformas, expiración, replay, concurrencia, scopes parciales, cifrado/AAD, reinicio y desconexión. Capturas de Playwright opcionales con `SOCIAL_OAUTH_SCREENSHOTS`. Docker QA comprueba el stack completo y el secreto montado solo en API.

## Siguiente capa: protocolo real

El [adaptador TikTok](TIKTOK-OAUTH-CONNECTOR.md) implementa el protocolo de servidor y su vault aparte, sin conectar cuentas ni cambiar este sandbox.
