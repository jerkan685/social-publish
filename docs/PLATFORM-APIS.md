# Integraciones oficiales — investigación inicial 2026-12-24

Decisión del producto: Instagram, Facebook y TikTok tendrán tres conexiones independientes y tres flujos de vinculación separados; no agrupar Instagram/Facebook aunque ambas sean de Meta.

Las APIs y los términos cambian. Revalidar cada endpoint, versión, permiso y requisitos de formato con una app de prueba antes de activar el adaptador real.

## Instagram Reels

Instagram profesional (Business/Creator). Opción recomendada: Instagram API con Instagram Login, con autorización propia y permisos de publicación correspondientes. Meta también ofrece variante con Facebook Login para cuentas asociadas a una Page; no mezclar tokens/scopes/hosts entre variantes. Confirmar elegibilidad de la cuenta y permisos de publicación en App Review.

Flujo: obtener/refresh autorización; crear contenedor REELS con URL temporal de video y caption; persistir ID; consultar status hasta que esté listo; invocar media_publish; persistir el resultado y verificar publicación antes de declararla exitosa. TTL del contenedor y cuotas se leen/validan con la versión real del API. Si media_publish sufre timeout ambiguo, reconciliar sin crear otra publicación.

Documentación oficial:
- https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/
- https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing/

## Facebook Reels

Destinos: Páginas administradas, no perfiles personales arbitrarios. Obtener autorización y token de Page con permisos de creación y acceso necesarios; verificar tareas de usuario, alcance efectivo y App Review.

Flujo Page /video_reels: START para crear sesión; cargar video con URL o archivo según mecanismo oficial; FINISH con configuración permitida. Guardar identificador y consultar estado del video hasta confirmación. No interpretar recepción de bytes como publicado. Validar cambios de versión/configuración antes del primer envío.

Documentación oficial:
- https://developers.facebook.com/docs/graph-api/reference/page/video_reels/
- https://developers.facebook.com/docs/graph-api/reference/page/videos/

## Threads

Admite cuentas personales o de creador de Threads con autorización OAuth independiente (`threads.net/oauth/authorize`), sin compartir tokens ni configuración con Instagram o Facebook. Permisos mínimos: `threads_basic` y `threads_content_publish`.

Flujo en `graph.threads.net/v1.0`: crear contenedor (`POST /{user_id}/threads`, `media_type=VIDEO`, `video_url` mediante grant temporal HTTPS propio y `text` de hasta 500 caracteres); consultar estado (`GET /{container_id}?fields=id,status`) hasta `FINISHED`; publicar (`POST /{user_id}/threads_publish` con `creation_id`); verificar el objeto publicado (`GET /{media_id}?fields=id,media_type` confirmando `VIDEO`). En desarrollo funciona con *Threads Testers*; el acceso general requiere Meta App Review.

Documentación oficial:
- https://developers.facebook.com/docs/threads/
- https://developers.facebook.com/docs/threads/posts

## YouTube Shorts

Admite canales personales de Google o Brand Accounts mediante Google OAuth 2.0 + PKCE (S256) y YouTube Data API v3 (`youtube.readonly`, `youtube.upload`). No existe un endpoint separado de Shorts: YouTube clasifica automáticamente videos verticales cortos (9:16, recomendado ≤ 60 s / hasta 3 min).

Flujo oficial: iniciar sesión de carga reanudable (`POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`) con título (≤ 100 caracteres, sin `<` ni `>`), descripción (≤ 5000 caracteres) y `privacyStatus` explícito (`public`, `unlisted` o `private`); validar host del encabezado `Location` en `www.googleapis.com`; transferir chunks alineados a múltiplos de 256 KiB (`8 MiB`) validando `308 Resume Incomplete` y rango hasta recibir el `id` final; consultar `videos.list?part=status` hasta `uploadStatus=processed`.

Documentación oficial:
- https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
- https://developers.google.com/youtube/v3/docs/videos/insert

## Bilibili (Open Platform)

Requiere una aplicación registrada y aprobada en Bilibili Open Platform (`openhome.bilibili.com`, sujeto a verificación de identidad real o entidad empresarial en China continental). Autorización independiente mediante OAuth 2.0 (`account.bilibili.com/pc/account-zn/auth`, `api.bilibili.com/x/account-oauth2/v1/token` y `refresh_token`) con permisos `USER_INFO` y `ARC_BASE`.

Flujo oficial de publicación (`member.bilibili.com/arcopen/...` firmado con HMAC-SHA256 v2.0): inicializar carga (`archive/video/init`) para obtener `upload_token`, transferir fragmentos binarios `application/octet-stream` (8 MiB) al CDN `openupos.bilivideo.com/video/v2/upload` sin enviar `access-token` ni cabeceras de firma, consolidar (`archive/video/complete`), enviar metadatos (`archive/add-by-utoken`: título ≤ 80 caracteres, descripción ≤ 2000 caracteres, etiquetas y categoría) para obtener `resource_id`, y consultar `archive/view` hasta confirmar aprobación de moderación (`state = 0`).

Documentación oficial:
- https://openhome.bilibili.com/doc/4/0c532c6a-e6fb-0aff-8021-905ae2409095

## TikTok

Hay dos productos del Content Posting API:
- Direct Post: alcance video.publish, consulta creator_info inmediatamente antes de confirmación; mostrar display name, privacidad permitida sin asumir elección, interacciones, duración máxima y disclosures. Consentimiento explícito antes de enviar. Iniciar con /v2/post/publish/video/init/, guardar publish_id, transferir por FILE_UPLOAD o PULL_FROM_URL desde dominio/prefijo verificado, consultar status/fetch o webhooks registrados.
- Upload/draft: alcance video.upload; el usuario completa el post en TikTok. Reportar borrador listo, no publicación pública.

**Restricción de negocio crítica:** TikTok exige auditoría para publicación pública vía Direct Post; los clientes sin auditoría tienen restricciones de visibilidad privada. Sus Content Sharing Guidelines descartan herramientas internas para subir al conjunto de cuentas que administra el propietario o su equipo. El producto debe ser una experiencia legítima destinada a creadores externos, con control del creador y cumplimiento de las guías, si desea optar a auditoría. No se garantiza aprobación. Si el caso real es exclusivamente interno y no cumple el acceso por API, ofrecer exportación/manual, nunca Selenium, cookies de sesión o endpoints privados. Incluso los borradores requieren autorización y acceso al producto correspondiente.

No establecer privacidad automáticamente ni añadir marca/agua promocional al contenido enviado. Respetar cuotas de posting y uploads, flags comerciales y cambios de cuenta. No ocultar a usuarios que un borrador exige terminar en TikTok.

Documentación oficial:
- https://developers.tiktok.com/docs/en/content-posting-api-overview
- https://developers.tiktok.com/docs/en/content-posting-api-get-started
- https://developers.tiktok.com/docs/en/content-posting-api-reference-query-creator-info
- https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post
- https://developers.tiktok.com/docs/en/content-sharing-guidelines

## Perfil de medios inicial

Exportación conservadora seleccionada por producto: MP4 H.264 + AAC, vertical 9:16, 1080×1920 a 30 fps cuando el original lo permite, sin ampliar/cortar a la fuerza; evitar marcas de agua promocionales. Duración y bitrate máximos son valores de proveedor y cuenta, no constantes universales. FFprobe determina características; preflight rechaza o solicita adaptación explícita según el destino. El original se conserva. No recuperar ni incorporar música de terceros sin derechos.

## Validación real

Cada conector necesita una cuenta de prueba autorizada, credenciales de un App ID del propietario, permisos/revisión requeridos y video propio aprobado para el ensayo. Ningún conector real fue probado aún. No meter secretos en GitHub. Antes de habilitar publicaciones externas, validar cada ruta con sandbox/permisos de prueba y capturar IDs/estados sin datos sensibles.

Los [conectores HTTPS independientes y almacén cifrado de Instagram/Facebook](META-OAUTH-PERSISTENCE.md) ya tienen componentes locales probados; no habilitan publicación ni prueban permisos externos.
