# Protocolos de publicación real (incremento sin activar)

Verificados contra documentación oficial de diciembre 2026. Los clientes HTTP de servidor son independientes y no están montados en el worker de simulación. Cada fase mutante es explícita, sin reintentos automáticos; el futuro worker debe persistir la identidad y el resultado de cada fase, y reconciliar antes de repetir una fase ambigua. Los tests usan transportes sintéticos, sin token real ni llamadas a proveedores.

## TikTok (solo borradores)

`TikTokDraftClient`: inicializar con FILE_UPLOAD, enviar chunks en orden y verificar el offset reconocido, consultar estado con publish_id. El identificador y URL temporal deben guardarse antes de transferir; la URL es una credencial temporal (no logs ni navegador). Se limita el host de subida al endpoint documentado, y jamás se envía el access token al CDN. Un 201 de transferencia no equivale a post. Se distingue borrador enviado al buzón de TikTok de una publicación confirmada por el propio usuario. No se implementa Direct Post antes de auditoría/aprobación.

Fuentes: [inicio de borrador](https://developers.tiktok.com/docs/en/content-posting-api-reference-upload-video/), [transferencia](https://developers.tiktok.com/docs/en/content-posting-api-reference-send-video-file), [estado](https://developers.tiktok.com/docs/en/content-posting-api-reference-get-video-status/).

## Instagram Login

`InstagramReelClient`: crear contenedor en graph.instagram.com, consultar status_code, publicar solo FINISHED, verificar media_product_type. No utilizar el endpoint de subida reanudable documentado únicamente para Facebook Login: SocialPublish usa Instagram Business Login independiente. Se exige una URL HTTPS de grant opaco en el dominio configurado y ruta fija. El servidor de grants temporales todavía debe implementarse, vinculado a la identidad del medio y aprobación; no aceptar una URL de video externa proporcionada por el cliente. Un contenedor PUBLISHED nunca vuelve a enviarse a media_publish.

Fuente: [Meta Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing).

## Facebook Page

`FacebookReelClient`: inicialización para la página explícitamente autorizada, verificación del URL de transferencia contra el host y video_id esperados, subida binaria por streaming, consulta de estado, FINISH separado y confirmación posterior. No cargar perfiles personales. La respuesta success de FINISH significa enviado, no publicado; el estado final de publicación exige evidencia de fase de publicación completa y video listo. Se conserva el proof oficial de Meta para Graph, sin enviar tokens en la URL de Graph. El flujo debe enlazarse al ID de conexión y al consentimiento exacto antes de habilitarlo.

Fuentes: [Meta Graph v27 Page Video Reels](https://developers.facebook.com/docs/graph-api/reference/page/video_reels/), [colección oficial Meta Reels](https://www.postman.com/meta/facebook/documentation/r56bjfd/facebook-api?entity=request-23987686-a9ea20fe-d410-4804-8bbe-5cc5985e9443).

## Threads (Video)

`ThreadsVideoClient`: crear contenedor `VIDEO` en `graph.threads.net/v1.0/{user_id}/threads` usando un grant HTTPS opaco emitido por el servidor (`/provider-media/<token>`) y texto opcional de hasta 500 caracteres, consultar `fields=id,status` hasta `FINISHED`, publicar en `/{user_id}/threads_publish` solo si sigue en `FINISHED` y verificar `media_type=VIDEO`. Nunca acepta URLs externas provistas por el cliente ni reenvía un contenedor ya `PUBLISHED`. Las migraciones aditivas `009` a `012` habilitan `threads` en sandbox OAuth, cola demo, almacén OAuth Meta y cola de entregas reales (`mode='video'`). Ver [conector OAuth de Threads](THREADS-OAUTH-CONNECTOR.md).

## YouTube Shorts (Resumable Upload)

`YouTubeShortsClient`: inicializa una sesión de subida reanudable en `www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` con título derivado de la primera línea (≤ 100 caracteres, sin `<`/`>`), descripción y visibilidad explícita (`public`, `unlisted` o `private`), valida el encabezado `Location` antes de guardar la URL cifrada en el checkpoint, transfiere chunks de 8 MiB (múltiplo exacto de 256 KiB) comprobando `308` y `Range`, elimina la URL de sesión tras el último chunk y confirma `uploadStatus=processed` mediante `videos.list?part=status`. Las migraciones `013` a `016` habilitan `youtube` en sandbox OAuth, cola demo, almacén OAuth independiente (`sp_provider_youtube_*`) y cola real (`mode='short'` + columna `privacy`). Ver [conector OAuth de YouTube](YOUTUBE-OAUTH-CONNECTOR.md).

## Bilibili (Open Platform Video)

`BilibiliVideoClient`: inicializa la subida firmada con ArcOpen Signature v2.0 (`member.bilibili.com/arcopen/fn/archive/video/init`), persiste `upload_token` cifrado en el checkpoint sin exponerlo al cliente, transfiere fragmentos binarios `application/octet-stream` de 8 MiB a `openupos.bilivideo.com/video/v2/upload` (jamás envía `access-token` ni cabeceras firmadas al CDN), invoca `archive/video/complete`, envía la publicación en `archive/add-by-utoken` (título ≤ 80 caracteres, descripción ≤ 2000 caracteres, etiquetas) limpiando `upload_token` del checkpoint y consulta `archive/view` hasta confirmar moderación (`state=0`) o rechazo definitivo. Las migraciones `017` a `020` habilitan `bilibili` en sandbox OAuth, cola demo, almacén OAuth independiente (`sp_provider_bilibili_*`) y cola real (`mode='video'`). Ver [conector OAuth de Bilibili](BILIBILI-OAUTH-CONNECTOR.md).

## Pendiente antes de activar

Cola de publicación separada de la demo, acceso a credenciales ligado al ID/revisión de la conexión y al workspace, medio verificado por descriptor, grant temporal autorizado para Instagram, persistencia cifrada del upload URL, consentimiento explícito (incluyendo modalidad TikTok y disclosure IA) por destino, leases y checkpoints, polling/reconciliación, controles de cuotas y aprobación de apps. Nunca ejecutar estos clientes desde tests reales ni desde el sandbox local.

## Checkpoints y cola separada

Se agregó un ejecutor de fases que avanza un solo paso por llamada, sin resolver automáticamente estados ambiguos. La migración 008 y el store de cola real se mantienen separados de los datos simulados. Cada trabajo guarda el ID/revisión exactos de conexión, snapshot de contenido/modo/disclosure, consentimiento en servidor, lease, eventos y checkpoint cifrado mediante AES-GCM con AAD de tenant/job/revisión. Un lease vencido termina en resultado incierto; no vuelve a encolarse automáticamente. La transacción de creación valida medio H.264 y conexión seleccionada, aplica idempotencia, y trata cada plataforma independientemente. El DTO público no expone ni la credencial ni URL de upload. La integración PostgreSQL se ejecuta en una base dedicada con cuentas/grants sintéticos; no invoca redes.

Próxima integración: conectar el worker real a esta cola con adquisición de credenciales por ID/revisión, media verificada y grant temporal Instagram; exponer endpoints HTTPS solo bajo consentimiento y conectar el compositor. Ninguno se habilita en la prueba de conexiones.

El modo privado publish_trial también monta rutas HTTPS de aprobación y estado, worker de las tres plataformas, lectura verificada por descriptor y grants temporales. Ver [prueba privada](MVP-CONNECTION-TRIAL.md). Validación en CI y pruebas reales con proveedores son etapas distintas.
