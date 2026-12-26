# Conector OAuth de Bilibili (Open Platform)

Conector servidor independiente para **Bilibili** mediante **Bilibili Open Platform** (`openhome.bilibili.com`), OAuth 2.0 y firma criptográfica **ArcOpen Signature v2.0 (HMAC-SHA256)**. Mantiene su propia bóveda cifrada (`BilibiliCredentialVault`), tablas independientes de flujos/conexiones y cookie de retorno HTTPS, separado de Meta, TikTok y YouTube.

## Requisitos y elegibilidad

- Requiere una aplicación aprobada en **Bilibili Open Platform** (`openhome.bilibili.com`) con credenciales `client_id` (AppKey) y `client_secret` (AppSecret), verificación de identidad real o entidad empresarial conforme a los requisitos de la plataforma y callback HTTPS exacto: `https://DOMINIO/oauth/callback/bilibili`.
- Permisos mínimos obligatorios (separados por coma): `USER_INFO` y `ARC_BASE`.
- No utiliza cookies de sesión, scraping ni automatización de navegador.

## Flujo de autorización, firma y desconexión

1. **Inicio (`beginBrowser`):** genera `state` de 256 bits (almacenado solo como hash SHA-256 en `sp_provider_bilibili_flows`) y ticket `__Host-sp-bilibili-return` (`SameSite=Lax`, `HttpOnly`, `Secure`, TTL 300 s).
2. **Autorización:** redirige a `https://account.bilibili.com/pc/account-zn/auth` con `client_id`, `response_type=code`, `redirect_uri`, `scope=USER_INFO,ARC_BASE` y `state`.
3. **Canje en servidor (`BilibiliOAuthClient.exchange`):**
   - `POST https://api.bilibili.com/x/account-oauth2/v1/token` con `client_id`, `client_secret`, `grant_type=authorization_code` y `code`. Verifica `refresh_token` y scopes requeridos devueltos por el servidor de tokens.
   - `GET https://member.bilibili.com/arcopen/fn/user/account/info` firmado con **ArcOpen Signature v2.0** (`x-bili-accesskeyid`, `x-bili-content-md5`, `x-bili-signature-method: HMAC-SHA256`, `x-bili-signature-nonce`, `x-bili-signature-version: 2.0`, `x-bili-timestamp`, `access-token` y `Authorization`) para confirmar `openid` y nombre visible.
4. **Almacenamiento cifrado:** persiste la credencial en `sp_provider_bilibili_connections` (migración [019_bilibili_oauth_protocol.sql](../db/migrations/019_bilibili_oauth_protocol.sql)) cifrada con AES-256-GCM y AAD ligado a `workspaceId`, `id`, `revision`, `bilibili_connection` y `configurationFingerprint`.
5. **Renovación (`refresh`):** ejecuta `POST https://api.bilibili.com/x/account-oauth2/v1/refresh_token` bajo lease/fencing y revalida que `openid` no haya cambiado.
6. **Desconexión local (`disconnectLocal`):** elimina flujos y credenciales cifradas locales. Bilibili Open Platform no expone un endpoint público separado de revocación; el usuario puede revocar la aplicación desde la configuración de su cuenta en Bilibili.

## Pruebas

- Unitarias de OAuth, firma HMAC-SHA256 v2.0, bóveda y cliente de carga de video: `apps/api/test/bilibili-oauth.test.ts` y `apps/api/test/bilibili-video.test.ts`.
- Integración PostgreSQL + HTTPS: `apps/api/test/bilibili-oauth-store.integration.ts` (requiere DB local desechable `socialpublish_bilibili_test`).
- Ninguna prueba automatizada contacta servidores reales de Bilibili ni sube videos reales.
