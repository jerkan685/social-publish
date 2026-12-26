# Conector OAuth de Threads

Conector servidor independiente para **Threads** (`threads.net` / `graph.threads.net`). Mantiene su propia configuración pública, estado OAuth, cookie de retorno HTTPS y propósito criptográfico (`threads_connection`), separado de Instagram y Facebook.

## Requisitos y elegibilidad

- Admite **cuentas personales o de creador** de Threads autorizadas por su titular.
- Requiere una aplicación configurada en Meta for Developers con el producto Threads API y callback HTTPS exacto: `https://DOMINIO/oauth/callback/threads`.
- Permisos mínimos obligatorios: `threads_basic` y `threads_content_publish`.
- En modo desarrollo permite cuentas agregadas como *Threads Testers*; para usuarios generales requiere aprobación en Meta App Review.

## Flujo de autorización y renovación

1. **Inicio (`beginBrowser`):** genera `state` aleatorio de 256 bits almacenado como hash SHA-256 ligado a usuario, workspace, sesión, `configuration_identity` (`threads:<client_id>:<host>`) y ticket de retorno `__Host-sp-threads-return` (`SameSite=Lax`, `HttpOnly`, `Secure`, TTL 300 s).
2. **Autorización:** redirige a `https://threads.net/oauth/authorize` con `client_id`, `redirect_uri`, `response_type=code`, `scope=threads_basic,threads_content_publish` y `state`.
3. **Canje en servidor (`ThreadsOAuthClient.exchange`):**
   - `POST https://graph.threads.net/oauth/access_token` (formulario `authorization_code`) con lectura sin pérdida de precisión para `user_id` numérico de 64 bits.
   - `GET https://graph.threads.net/access_token?grant_type=th_exchange_token` para obtener el token de larga duración (hasta 60 días).
   - `GET https://graph.threads.net/v1.0/me?fields=id,username` con cabecera `Authorization: Bearer` verificando coincidencia exacta de `id`.
   - `GET https://graph.threads.net/v1.0/{user_id}/threads_publishing_limit?fields=quota_usage,config` para comprobar que el token dispone efectivamente de `threads_content_publish`.
4. **Almacenamiento cifrado:** persiste la credencial en `sp_provider_meta_connections` (migración aditiva [011_meta_oauth_threads.sql](../db/migrations/011_meta_oauth_threads.sql)) cifrada con AES-256-GCM y AAD ligado a `workspaceId`, `id`, `revision`, propósito `threads_connection` y `configurationIdentity`.
5. **Renovación (`refreshThreads`):** permitida cuando el token tiene al menos 24 horas de antigüedad y no ha expirado, mediante `GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token`, bajo lease/fencing y verificando identidad en `/v1.0/me`.
6. **Desconexión local:** elimina únicamente el flujo y la credencial de `threads` en SocialPublish sin afectar Instagram, Facebook ni TikTok. No implica revocación remota en Meta.

## Pruebas

- Unitarias de protocolo y seguridad: `apps/api/test/threads-oauth.test.ts` y `apps/api/test/meta-config-identity.test.ts`.
- Integración PostgreSQL + HTTPS: `apps/api/test/meta-oauth-store.integration.ts` (requiere instancia PostgreSQL local desechable `socialpublish_meta_test`).
- Ninguna prueba automatizada contacta servidores reales de Meta ni almacena tokens reales.
