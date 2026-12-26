# Prueba privada del panel OAuth real

Este incremento conecta el panel Next.js a los tres protocolos OAuth oficiales ya implementados. **No conecta cuentas, no publica videos, no crea aplicaciones de proveedores ni despliega nada por sí mismo.** El modo habitual de demo HTTP sigue intacto. En este modo de prueba privada se deshabilitan las publicaciones y métricas simuladas en el panel e ingreso HTTPS.

## Requisitos

- Un dominio HTTPS propio y certificado válido para ese host, registrado con cada proveedor. El servidor Node termina TLS; el listener se enlaza solamente a loopback, por defecto puerto 8443. Si se prepara acceso externo, se requiere un ingreso TCP en 443 que preserve la negociación TLS (no reescritura de cabeceras ni terminación HTTP en un proxy).
- PostgreSQL compartido con el API privado de autenticación; Next y API en loopback (puertos 3000 y 3001). Nunca exponer directamente estos puertos.
- Cuenta SocialPublish de prueba previamente registrada localmente antes de habilitar esta modalidad. Registro público deshabilitado. El modo no sustituye administración de usuarios, recuperación, revisión de seguridad y despliegue productivo.
- Una aplicación de prueba por proveedor, claves, permisos y callbacks registrados: `https://DOMINIO/oauth/callback/instagram`, `/oauth/callback/facebook`, `/oauth/callback/threads`, `/oauth/callback/tiktok`, `/oauth/callback/youtube`, `/oauth/callback/bilibili`. Consultar [Instagram](INSTAGRAM-OAUTH-CONNECTOR.md), [Facebook](FACEBOOK-OAUTH-CONNECTOR.md), [Threads](THREADS-OAUTH-CONNECTOR.md), [TikTok](TIKTOK-OAUTH-CONNECTOR.md), [YouTube](YOUTUBE-OAUTH-CONNECTOR.md) y [Bilibili](BILIBILI-OAUTH-CONNECTOR.md).
- Secretos en archivos privados fuera del checkout, sin logs, sin enviarlos al navegador. Llaves AES-256 independientes por proveedor, distintas de las de sandbox, cada archivo con 64 caracteres hexadecimales; además una llave independiente de 256 bits para el HMAC de las cuotas de ingreso. No compartir ni regenerar una llave que cifra conexiones existentes.

## Configuración del entorno privado

Usar Node 24, instalar dependencias bloqueadas y compilar ambos proyectos:

```sh
npm run install:apps
npm --prefix apps/api run build
npm run build:web
```

Configurar ambos procesos web/API con la misma base y gateway privado como descrito en [AUTH-DEMO.md](AUTH-DEMO.md). En el proceso Next establecer `SOCIAL_MVP_MODE=connections` y `SOCIAL_MVP_ORIGIN=https://DOMINIO`, además de `SOCIAL_AUTH_MODE=local`, `SOCIAL_DEMO_GATEWAY_MODE=local` y la ruta al archivo de clave del gateway. Iniciar API privado normal con auth local en 3001 y Next mediante:

```sh
npm --prefix apps/web start -- --hostname 127.0.0.1 --port 3000
```

El ingreso HTTPS (tercer proceso) comparte las variables PostgreSQL; establecer:

| Variable | Descripción |
|---|---|
| SOCIAL_MVP_MODE | connections |
| SOCIAL_MVP_ORIGIN | HTTPS exacto, sin barra final ni puerto |
| SOCIAL_MVP_PROVIDERS | instagram,facebook,threads,tiktok,youtube,bilibili o subconjunto |
| SOCIAL_MVP_PORT | 8443 por defecto; puerto loopback ≥1024 |
| SOCIAL_TLS_KEY_FILE / SOCIAL_TLS_CERT_FILE | Archivos PEM privados de TLS |
| SOCIAL_INSTAGRAM_CLIENT_ID / SOCIAL_INSTAGRAM_SECRET_FILE | ID público y ruta a secreto de la aplicación Instagram |
| SOCIAL_FACEBOOK_CLIENT_ID / SOCIAL_FACEBOOK_SECRET_FILE | ID público y ruta a secreto de Facebook |
| SOCIAL_THREADS_CLIENT_ID / SOCIAL_THREADS_SECRET_FILE | ID público y ruta a secreto de la aplicación Threads |
| SOCIAL_META_VAULT_FILE | Llave AES-256 independiente para Meta |
| SOCIAL_TIKTOK_CLIENT_KEY / SOCIAL_TIKTOK_SECRET_FILE | Identificador público y ruta a secreto TikTok |
| SOCIAL_TIKTOK_VAULT_FILE | Llave AES-256 de TikTok |
| SOCIAL_YOUTUBE_CLIENT_ID / SOCIAL_YOUTUBE_SECRET_FILE | ID cliente OAuth de Google y ruta a secreto de YouTube |
| SOCIAL_YOUTUBE_VAULT_FILE | Llave AES-256 independiente para YouTube |
| SOCIAL_BILIBILI_CLIENT_ID / SOCIAL_BILIBILI_SECRET_FILE | AppKey pública y ruta a AppSecret de Bilibili Open Platform |
| SOCIAL_BILIBILI_VAULT_FILE | Llave AES-256 independiente para Bilibili |
| SOCIAL_RATE_LIMIT_KEY_FILE | Llave 256-bit separada obligatoria para [cuotas de ingreso](PRODUCTION-HARDENING.md) |
| SOCIAL_OAUTH_RENEWAL | off (predeterminado) o enabled; [renovación autónoma autorizada](OAUTH-RENEWAL.md) |

```sh
node apps/api/dist/apps/api/src/mvp-main.js
```

El panel emite el mismo cookie `__Host-sp-session` Strict/Secure/HttpOnly que utilizan los tres manejadores TLS. Los tickets Lax son separados. No se reenvía la ruta callback a Next ni se copian tokens al frontend. El proxy fija destino local y host exacto, bloquea cabeceras de forwarding, orígenes externos, y rutas de escritura de simulación. Cuenta Facebook requiere elegir explícitamente página; Instagram requiere profesional; TikTok autoriza borradores, no Direct Post público.

El modo [seguridad de cuentas verificada](ACCOUNT-SECURITY.md) es opt-in y exige configuración coherente de API, Next e ingreso HTTPS y relay autorizado; el registro público sigue prohibido.

## Pruebas y límites

- `npm run test:api`: pruebas TLS reales con certificados desechables y stores de fixture, rutas independientes, cookie requerido, forwarding, origen, traversal, destinos y escrituras simuladas prohibidas.
- `npm run test:web`: contratos y separación de cookies local/HTTPS; registro externo deshabilitado.
- `npm --prefix apps/web run test:mvp:browser`: panel Next real sobre TLS y Chromium; API privada y estados OAuth sintéticos, inicio/cierre, cookie seguro, navegación de cuentas y bloqueo de simulación. Las pruebas de PostgreSQL + OAuth previas siguen activas.
- El modo connections no monta el worker de publicación. El modo publish_trial descrito abajo es un opt-in explícito separado; requiere un despliegue autorizado y cuentas de prueba. Los controles productivos (gestión de usuarios pública, API oficiales con conciliación, almacenamiento temporal para Meta, carga y polling TikTok, métricas reales y revisión de proveedores) son pendientes explícitos.

## Modo de publicación privada (opt-in adicional)

Después de verificar el modo `connections`, existe el modo `publish_trial` para conectar el mismo panel a la cola durable y a los tres clientes HTTP oficiales. Requiere **todos** los proveedores configurados, las mismas variables DB, el API privado iniciado con `SOCIAL_MEDIA_MODE=local` (FFprobe operativo) y `SOCIAL_MEDIA_ROOT` compartida con el proceso HTTPS. Debe existir la raíz de medios privada del API. Ambos procesos web/HTTPS usan `SOCIAL_MVP_MODE=publish_trial`; añadir `SOCIAL_LIVE_CHECKPOINT_KEY_FILE` (tercera llave AES-256 independiente). Mantener el mismo origen HTTPS y NO iniciar el worker de simulación para este modo. El listener sigue loopback y requiere DNS/certificado/ingreso TCP propios antes de autorizar proveedores.

El modo genera un compositor real: seleccionar un MP4 H.264, verificar el medio privado, marcar redes y textos por destino, revisar cuenta/consentimiento y confirmar. TikTok no recibe una publicación directa ni el texto: el usuario completa el borrador en la app. Un envío puede terminar con resultados diferentes por red. Meta requiere una URL temporal accesible desde sus servidores; el grant de Instagram es opaco, limitado al medio autorizado y dura 15 minutos o hasta estado terminal. El worker ejecuta una fase por claim (lease), persiste checkpoints cifrados y consulta estado sin repetir una mutación incierta. En caso de error incierto no ofrecer reenvío automático. El modo de prueba no permite eliminación de medios mediante el panel mientras el worker está habilitado; se conserva el lifecycle local de 24 h.

Los clientes y el modo no se han probado con una cuenta real en esta entrega. Se requieren credenciales, dominios verificados y revisión de las plataformas, y una prueba autorizada por el propietario con contenido de prueba. No habilitar público general: faltan gestión de usuarios producto, renovaciones automáticas y revisión externa. La métrica real sigue fuera de esta prueba.
