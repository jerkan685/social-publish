# Métricas de publicaciones — SocialPublish

**Decisión del propietario, 24/12/2026:** incorporar un panel de rendimiento por publicación, comparando Instagram, Facebook y TikTok. El módulo de interfaz se adelanta al prototipo; las consultas reales dependen de credenciales, permisos y publicación oficial confirmada, y no bloquean el cierre del compositor básico.

## Qué está disponible en esta entrega

- Navegación Métricas y entrada desde el historial de cada video. Modo normal: estados locales simulados, sin cifras remotas, nunca un borrador o un resultado incierto como publicación real.
- Modo **ejemplo con datos ficticios**, explícito y separado, opt-in: dos vídeos de ejemplo, filtro por red, totales de reproducciones/reacciones/comentarios/compartidos, evolución de siete lecturas diarias y desglose por plataforma (alcance, guardados y tiempo medio donde aplican). No se calcula una audiencia única combinada.
- `—` significa dato no disponible; 0 es un valor real en una medición (en el ejemplo, una cifra ficticia de 0). Las sumas parciales muestran la cobertura, no rellenan campos ausentes. La gráfica usa conteos acumulados por día de medición, no incrementos inventados ni interpolaciones. No se mezclan cifras de muestra con el historial del usuario.

## Capacidades y autorización reales (pendiente)

| Plataforma | Fuente autorizada | Campos objetivo |
| --- | --- | --- |
| Instagram profesional | `GET /{ig-media-id}/insights`, Instagram Login requiere `instagram_business_basic` y `instagram_business_manage_insights`; Facebook Login usa `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` y los permisos adicionales solo cuando corresponde. Revalidar alcance y disponibilidad por tipo de contenido en App Review. | Reproducciones/views, likes, comentarios, compartidos, alcance, guardados y tiempos disponibles. |
| Facebook Pages | `GET /{video-id}/video_insights`, token de Page, `read_insights` y acceso/tarea autorizados; otras lecturas de contenido solo si son necesarias y aprobadas. | `fb_reels_total_plays`, alcance, reacciones por tipo, acciones sociales, tiempo medio de visualización y retención. Si el proveedor no desglosa comentarios/compartidos, no inventar su reparto. |
| TikTok | Display API `/v2/video/query/`, scope `video.list` independiente de publicar. Hasta 20 IDs de videos propios por solicitud, con autorización. | `view_count`, `like_count`, `comment_count`, `share_count`. No prometer alcance, guardados, retención ni contenido de comentarios a través de Display API. Solo videos públicos/autorizados que se puedan identificar y vincular. |

Fuentes oficiales: [Instagram Media Insights](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights), [Meta Insights](https://developers.facebook.com/docs/insights/references/), [Facebook Video Insights](https://developers.facebook.com/docs/graph-api/reference/video/video_insights/), [TikTok Display API](https://developers.tiktok.com/docs/en/display-api-overview), [TikTok Video Query scope y campos](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-query). La disponibilidad efectiva puede cambiar por cuenta, permisos, privacidad, versión y política; verificar antes de habilitar cada adapter. No usar Research API para esta funcionalidad comercial, scraping, cookies ni endpoints privados.

La documentación de Instagram advierte que las métricas pueden demorar hasta 48 horas y una respuesta vacía no equivale a un cero. Usar métricas orgánicas `views`, `likes`, `comments`, etc., no `crossposted_views`, `facebook_views` o totales incluyendo Facebook/promoción al sumar Instagram y Facebook.

Decodificadores puros de contratos documentados en `provider-metrics.ts`, probados con fixtures sintéticos (sin OAuth, sin red, sin tokens): TikTok Video Object, Meta lifetime unívoco, conteos explícitos y conversión Facebook milisegundos a segundos. No interpretar `post_video_social_actions` combinado como comentarios/compartidos separados ni sumar desglose y total simultáneamente. Tiempo medio Instagram queda desconocido hasta confirmar unidad en la respuesta autorizada. Antes de habilitar un proveedor, contrastar la estructura exacta con fixtures autorizados; estos decodificadores no prueban autenticación ni pertenencia de un video.

## Contrato persistente objetivo (sin implementación productiva todavía)

- `publication_targets` mantiene ID externo confirmado por conexión; un draft sin publicación reconciliada no tiene métricas. ID externo no es suficiente para probar pertenencia: verificar workspace, cuenta, permisos y estado.
- Tabla `metric_snapshots`: workspace_id, target_id, provider, external_post_id, observed_at UTC, metric_key nativa, value nullable, unit, period, version y status (`available|not_supported|not_authorized|stale|unavailable`). FK compuesta por workspace/target, índice (workspace_id,target_id,observed_at DESC), clave de idempotencia por target, métrica y timestamp/revisión. No almacenar tokens ni texto de comentarios dentro de métricas.
- Servicio de analytics obtiene métricas **solo lectura** posteriores a una publicación confirmada utilizando adapter por red. Credencial cifrada server-side con permiso de lectura separado. Si se revoca, evitar nuevas consultas, distinguir histórico stale, y aplicar retención/borrado según política de datos. No habilitar permisos más amplios para leer métricas que no necesita el usuario.
- Worker separado de publicación: planificación adaptativa propuesta (24h, 72h, 7d o frecuencia permitida), límites por cuenta/tenant, cache y paginación; backoff/jitter, `Retry-After`, quotas, reconnect cuando corresponde. Rate limit o retraso no genera 0; mostrar fecha de última lectura y estado. No refrescar en cada render ni exponer secretos o raw provider errors. La tarea de lectura no dispara publicación, reintento ni edición.
- API planeada `GET /v1/publications/:id/metrics` valida sesión, rol y pertenencia; responde snapshots normalizados, campos no soportados y timestamps de datos. Nunca incluye IDs ajenos, credenciales, metadata innecesaria, `null` convertido a 0 o suma de alcance de usuarios únicos en distintas redes. Mantener definición/unidad de cada plataforma.

## Casos de prueba

| ID | Verificación |
| --- | --- |
| MET-01 | Estado vacío sin cuentas: ninguna métrica ficticia aparece hasta optar por el ejemplo. |
| MET-02 | Ejemplo opt-in, cambio de video/red, agregación parcial y datos diarios deterministas. |
| MET-03 | Un resultado local simulado/borrador abre métricas sin falsos contadores. |
| MET-04 | Volver al compositor conserva borrador; ejemplo no escribe historial ni llama redes. |
| MET-05 | Dashboard responsive 320, 390, 768 y 1440 px; controles accesibles y sin overflow horizontal. |
| MET-U | Valores ausentes, cero, inválidos, desbordamiento, deduplicación, última lectura, timestamps, ranking y huecos de gráfica. |
| MET-P | Decodificadores de datos conocidos, duplicados, periodos incorrectos, campos ausentes, alcance y métricas crosspost, unidad de tiempo y acciones combinadas. |
| MET-06 | Filtros, gráfica y ejemplos no realizan solicitudes a proveedores. |
| MET-07 | Eliminación de historial en otra pestaña borra la selección de métricas local, sin datos huérfanos. |
| MET-08 (pendiente API real) | Permisos incorrectos, video ajeno, revocación, no publicado, lectura parcial, cuota/reintento y protección de tenant. |
| MET-09 (pendiente DB/worker) | Persistencia de snapshots, retención, reconciliación, expiración y backoff, sin side effects de publicación. |

Pruebas y documentación no sustituyen aprobación de proveedores. Confirmar el flujo con cuentas autorizadas antes de indicar datos reales.

## Evidencia ejecutada de esta entrega

- `npm run test:all`: 161/161 (49 dominio, 39 integración HTTP local, 68 lógica web, 5 security). Build Next y TypeScript aprobados.
- `npm run test:browser`: 46/46 Chromium, incluyendo diez E2E de métricas y las regresiones previas. 207/207 total local. Se verificaron 320, 390, 768 y 1440 px, sin overflow, lectura diaria de gráficos, cobertura parcial, datos locales/sintéticos separados y limpieza concurrente.
- Se ajustó el tamaño del gráfico al contenedor luego de inspeccionar el render móvil; se repetieron los tests. Sin red de proveedores ni métricas reales. CI QA y Docker se ejecutan en el PR de esta entrega.
