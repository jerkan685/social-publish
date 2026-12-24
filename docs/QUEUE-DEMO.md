# Cola durable de publicación (simulación local)

El modo de cola agrega un worker real, independiente del API HTTP, que procesa **trabajos sintéticos** por red. No hay llamadas ni publicaciones en Instagram, Facebook o TikTok, y no se utilizan credenciales sociales. Requiere [medios privados](PRIVATE-MEDIA.md), autenticación local y PostgreSQL.

## Ejecutar

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml -f compose.media.yaml -f compose.queue.yaml up --build -d --wait
```

Usar los mismos siete archivos con `down` para detener conservando datos. Abrir el panel, elegir video y destinos, seleccionar un escenario de prueba del worker y confirmar. La subida privada se verifica antes de crear el lote. El servidor devuelve 202 y el historial sigue la cola cada 1,5 segundos mientras hay trabajos activos en la primera página. Las demás capas y su historial de sincronización previa quedan intactos si no se activa el modo cola.

- **Exitoso:** Instagram/Facebook confirmaciones simuladas; TikTok borrador, no post público.
- **Fallo temporal Facebook:** solo ese trabajo entra a retry_wait, los otros destinos terminan normalmente.
- **Resultado incierto Instagram:** no hay reintento automático ni botón para repetirlo.
- **Intentos agotados Facebook:** tres intentos máximos con rechazo definitivo simulado; los destinos exitosos no se duplican.
- Ver **Trazabilidad** para eventos persistidos por destino. El botón Reintentar ahora solo adelanta un trabajo en retry_wait; no crea otro trabajo ni consume un intento por click.

## Invariantes y arquitectura

- Migración 004 checksummed: lote, tres o menos jobs y eventos de encolado se insertan en una transacción. Unicidad `(workspace_id,idempotency_key)` y `(batch_id,platform)`; la huella de aprobación incorpora contenido, destinos, textos, consentimientos y escenario, sin guardar captions ni bytes en PG. La autorización deriva de la sesión del propietario.
- El worker únicamente reclama jobs due usando `SELECT ... FOR UPDATE SKIP LOCKED` y registra intento/lease/evento en la misma transacción. Dos workers no reclaman el mismo destino. El token de lease, intento y vencimiento cercan la actualización final; un resultado tardío no sobreescribe uno más nuevo. Se usa reloj de PostgreSQL para el vencimiento real.
- Lease máximo 30s; al vencer durante procesamiento, ese destino se convierte en `uncertain` por seguridad, **no** en queued. El simulador no inventa conciliaciones. Una operación real requerirá consulta del identificador remoto antes de reanudar.
- Reintentos automáticos solo en rechazo temporal inequívoco (2s, 4s; máximo tres intentos). La petición manual solo adelanta el job existente y registra un único evento; estados publicados, borradores, inciertos y fallidos terminales no se reintentan.
- El worker vuelve a comprobar el consentimiento (15 minutos desde aprobación), existencia y SHA-256 de los bytes privados antes de realizar la simulación. Archivo no disponible/corrupto o consentimiento vencido termina en fallo sin efecto. Borrado manual del archivo bloqueado mientras hay trabajos queued/processing/retry_wait. Un objeto expirado mientras un worker está apagado falla de forma segura; el resultado histórico permanece.
- Cada transición genera un evento local con plataforma, intento, hora y código sanitizado; no se exponen secretos, IDs de lease, rutas, video o captions. Las vistas se derivan de los jobs, no de un supuesto éxito global.
- Docker worker solo en la red interna de datos, credencial DB montada y volumen de medios de solo lectura, sin clave de gateway/vault ni puertos. Worker de validación FFprobe sigue siendo diferente y sin red. Los dos son locales.

## QA

`npm run test:queue:postgres` y `npm run test:queue:browser` requieren la DB desechable `socialpublish_queue_test`, FFmpeg/FFprobe y Chromium. Se prueban concurrencia, conflictos, límite por workspace, lease vencido simulado en DB y caída real de un proceso reclamante con SIGKILL y espera del lease, resultado tardío, corrupción de archivo, vencimiento de consentimiento, retry manual concurrente, 204 solicitudes sobre capacidad 200, auditoría e historial. Playwright ejecuta Next, Nest, validador y worker reales, encola mientras el worker está detenido y verifica la recuperación y los estados tras reiniciar. Docker QA repite sobre servicios reales y valida persistencia.

## Límites de producción

Todavía faltan conexión OAuth real y revisión de proveedores, storage S3 y lifecycle transaccional, snapshots productivos completos y cifrados, preflight de compatibilidad, worker con conectores reales y reconciliación por ID/estado de cada proveedor, renovación de credenciales, event audit productiva y métricas reales. No usar este stack sin TLS, autorización productiva, rate limits y hardening. No se garantiza publicación simultánea ni atomicidad entre redes.
