# Subida real y almacenamiento privado (modo local)

El modo opcional de medios **sí transfiere los bytes del archivo** al backend local. Todavía no contacta ni publica con los proveedores. Requiere la [demo autenticada](AUTH-DEMO.md), gateway privado y PostgreSQL para cuentas/publicaciones. El almacenamiento de archivos es un adaptador local con promoción atómica, no S3 ni un sistema distribuido. No exponer el stack a Internet.

## Ejecutar
Después de crear los secretos locales de las guías anteriores, añadir el archivo Compose opcional:

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml -f compose.media.yaml up --build -d --wait
```

Abrir el panel, iniciar sesión, seleccionar video, editar texto y confirmar. El navegador calcula SHA-256, transmite datos a Next con PUT de streaming, Nest comprueba tamaño y hash de los bytes, el servicio de validación analiza el contenedor y recién después guarda el resultado de publicación simulado. El panel Cuentas muestra **Biblioteca de videos** con metadatos y opción explícita de borrar. En caso de fallo o timeout, reintentar exactamente el archivo y la clave original; no crea una segunda copia ni un nuevo resultado.

La carpeta privada `demo_private_media` es un volumen de Docker. Detener con los mismos seis archivos y `down` conserva datos; no usar `down -v` salvo eliminación deliberada. El modo sin `compose.media.yaml` mantiene exactamente el comportamiento anterior, sin subir bytes.

## Límites y protección

- Hasta 100 MiB por archivo, 180 segundos, dimensiones de 1 a 4096 px por eje y un flujo de video no adjunto; contenedores MP4/MOV y Matroska/WebM, codecs comunes H.264/HEVC/VP8/VP9/AV1/MPEG-4. El compositor sigue aceptando sus extensiones de demo y el backend valida el contenido.
- El proceso Node/Nest recibe el stream sin almacenar los 100 MiB en memoria; Next limita bytes en tránsito, rechaza Origin/Host y tipos/encoding inválidos, no reenvía cookies o headers arbitrarios. El navegador todavía lee el archivo local para SHA-256 mediante Web Crypto; se debe optimizar para archivos mayores antes de producción.
- Identidad y workspace salen de la sesión autenticada; el identificador es UUID, nunca un nombre o ruta aportada por el usuario. No hay URL pública de archivos ni descarga arbitraria. Listado solo de metadatos. La API exige un objeto propio y verificado antes de crear una publicación nueva; un replay idempotente ya aceptado sigue recuperando el resultado aun después de borrar el archivo.
- Almacenamiento de un solo proceso API: 1 GiB global, 300 MiB por workspace, máximo 10 archivos por usuario y hasta 100 en total. Una transferencia a la vez; se rechaza si no hay capacidad. Ficheros y metadatos se promueven de forma atómica dentro del mismo volumen. Un error o cancelación elimina la carpeta incompleta; sobras de crash se limpian tras una hora. Los objetos caducan a las 24h y se purgan al iniciar, cada minuto mientras el servidor está activo y al admitir una nueva transferencia. Eliminación inmediata a pedido desde el panel; el historial de simulación permanece.
- Servicio **media-validator** independiente: Docker `network_mode: none`, sin secretos de la API/base, UID 1001 distinto de API, raíz de solo lectura, límites CPU/RAM, protocolo y demuxers explícitamente permitidos. La carpeta de entrada se comparte con permisos limitados; un directorio sticky impide al validador quitar/reemplazar el video propiedad de la API, el archivo es de solo lectura para su grupo y los objetos promovidos quedan detrás de directorio 0700 de la API. API no ejecuta FFmpeg/FFprobe; el validador solo produce un JSON acotado de metadatos, y Nest verifica ese contrato.
- FFprobe usa un proceso sin shell, sin red en Docker, timeout 10s, límite de asignación y de salida, sin referencias MOV externas. Esto verifica contenedor y metadatos reales; **no** es validación exhaustiva de todos los cuadros, ni antivirus. Producción debe aislar/confinar el decodificador por objeto, revalidar hash al procesar, instalar parches y usar object storage privado/S3, URL temporal, cola durable y comprobaciones de formato/codec específicas de cada red. No subir contenido confidencial en la demo.

Referencia: [FFprobe](https://ffmpeg.org/ffprobe.html).

## Desarrollo y QA
En desarrollo iniciar `node infra/media-validator.mjs` con `SOCIAL_MEDIA_ROOT` un directorio privado absoluto y `ffprobe` en /usr/bin, y activar `SOCIAL_MEDIA_MODE=local` en API y web. En local el proceso no tiene aislamiento de red de Docker. Usar credenciales ficticias y una base dedicada.

`npm run test:media:postgres` y `npm run test:media:browser` requieren una base **desechable** `socialpublish_media_test`, FFmpeg/FFprobe, Chromium y las variables de conexión del entorno de test. Pruebas reales: MP4/H.264 y WebM/VP9 sintéticos, hash/tamaño, stream incorrecto, falso video rechazado, aislamiento, replay, borrado y publicación que exige el mismo objeto verificado. Docker QA prueba worker sin red, claves ausentes, acceso a archivos promovidos denegado y volumen persistente tras reiniciar servicios.

### Contención de rutas y archivos (SEC-01)

Las alertas CodeQL #3–6 (`js/path-injection`) identificaron trazas desde un cuerpo HTTP hasta las rutas de metadatos. El UUID existente ya restringía componentes; se añade defensa explícita: resolver cada hijo, comprobar prefijo con separador y padre exacto, comprobar que el directorio real corresponde al esperado y rechazar enlaces simbólicos. La lectura de JSON abre con `O_NOFOLLOW` / `O_NONBLOCK` y verifica el descriptor regular, un solo hardlink y un límite real de 4 KiB. La cola reutiliza el mismo verificador de ruta y descriptor, y calcula SHA-256 por bloques acotados.

Las pruebas de directorios temporales reprodujeron lectura y borrado fuera de `ready` si se sustituía ese directorio por un enlace local, y aceptación de hardlinks en video/metadatos. No es evidencia de una explotación HTTP remota: requiere manipulación local del volumen. Tras el arreglo se rechazan esos casos; una sustitución durante la transferencia tampoco debe escribir marcas ni eliminar la carpeta ajena. El directorio debe ser absoluto y canónico, sin enlaces de directorio; mantener los permisos del volumen y el aislamiento del validador. No se pretende proteger de carreras arbitrarias de un proceso privilegiado capaz de reemplazar directorios después de la comprobación; no compartir el volumen con procesos no confiables.

Referencia de regla: [CodeQL JS path injection](https://codeql.github.com/codeql-query-help/javascript/js-path-injection/).
