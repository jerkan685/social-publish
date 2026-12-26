# Gate de seguridad de SocialPublish (AUTH-01, AUTH-04, SEC-01, OPS-02)

**Modo de prueba privada; no habilita producción pública, hosting ni publicación por sí solo.** El objetivo de esta iteración es cerrar defectos reproducibles antes de conectar credenciales, manteniendo el aislamiento de las tres redes. No hay pruebas con cuentas reales.

## Protección compartida del ingreso HTTPS

La migración checksummed `011_ingress_rate_limits.sql` añade ventanas fijas de un minuto por categoría, con contadores por identidad y globales. La clave de la identidad se deriva mediante HMAC-SHA256 con una llave aleatoria de 256 bits que comparte todo el ingreso. No se registran IP, correo, token de sesión, rutas ni video en los contadores. IPv4 representada por IPv6 se normaliza; IPv6 utiliza prefijo /64. No se acepta ninguna cabecera Forwarded, X-Forwarded-* ni identificador arbitrario de workspace.

| Categoría | Límite por origen o workspace por minuto | Global por minuto |
|---|---:|---:|
| Autenticación / recuperación | 12 | 300 |
| Lecturas API | 180 | 3000 |
| Mutaciones API general | 30 | 500 |
| Subida de medios | 6 | 100 |
| Callback OAuth | 60 | 1200 |
| Lectura temporal de video por proveedor | 180 | 3000 |
| Documento raíz | 60 | 600 |
| Creación de envíos por workspace autenticado | 8 | 200 |

La identidad por workspace solo se usa **después** de autenticar sesión y comprobar ownership. Si otro origen agota su cuota, no incrementa el contador global ni crea registros adicionales. El pool tiene máximo 4 conexiones y un límite de espera local de 16 operaciones; PostgreSQL aplica locks transaccionales por categoría, timeout y reloj del servidor. Se mantienen como máximo la ventana actual y la anterior, más filas de categorías inactivas desde su último uso; al volver a utilizarse, elimina sus ventanas antiguas. La cuota fija admite ráfagas a ambos lados del límite temporal y **no es un servicio anti-DDoS**.

El ingreso devuelve 429 con `Retry-After` limitado a 1–60 segundos y el código `RATE_LIMITED`, o 503 seguro `RATE_LIMIT_UNAVAILABLE` si la base no responde. No despacha al upstream/proveedor ni encola el trabajo rechazado. El compositor mantiene la identidad de envío pendiente al recibir 429 y pide reintentar esa solicitud, sin generar otro identificador.

### Llave y red

Configurar `SOCIAL_RATE_LIMIT_KEY_FILE` en el proceso HTTPS. Crear una llave distinta de todas las llaves OAuth/gateway, fuera del repositorio, con permisos privados, por ejemplo:

```sh
umask 077
openssl rand -hex 32 > /ruta/privada/social-rate-limit-key
```

Todos los procesos de ingreso deben compartirla; una huella de configuración persistida impide arrancar instancias con una llave diferente. No rotarla como mecanismo para reiniciar límites; una rotación requiere ventana de mantenimiento y procedimiento explícito. La llave no viaja al frontend. Los límites se aplican al peer TCP real; si un proxy TCP oculta las IP de origen, los clientes comparten el límite de ese proxy. Validar esta topología antes de admitir usuarios externos. Nunca confiar en X-Forwarded-For para corregirlo. Se requiere mitigación de red externa y mediciones de carga para producción pública.

## Verificación

- Pruebas unitarias y HTTPS: `npm run test:api`.
- Pruebas del contrato y UX de 429: `npm run test:web`.
- Base desechable: `SOCIAL_INGRESS_TEST_DB_NAME=socialpublish_ingress_test npm --prefix apps/api run test:ingress:postgres` con las variables de DB de pruebas del workflow QA. Nunca apuntar a una base de producción.
- Los casos PostgreSQL reales prueban 24 peticiones concurrentes desde dos pools (12 aceptadas y 12 rechazadas), ausencia de IP persistida, límites globales sin crecimiento de filas bloqueadas, aislamiento por workspace y rechazo de llaves distintas.
- El bootstrap HTTPS real también se prueba con una DB desechable, una configuración ficticia sin conexiones ni llamadas a proveedores y el scheduler habilitado; rechaza llaves o modos inválidos y responde 429 al alcanzar la cuota.
- Los casos HTTP prueban que 429/503 no llegan al proveedor/upstream o cola, que X-Forwarded-For no suplanta la IP y que el usuario no puede consumir el bucket de otro workspace.

## Módulos complementarios

- [Seguridad de cuentas](ACCOUNT-SECURITY.md): verificación, recuperación, token de un solo uso, revocación de sesiones, relay cifrado y pruebas.
- [Renovación OAuth](OAUTH-RENEWAL.md): scheduler explícito por proveedor con persistencia, fences y backoff; Facebook exige reconectar cuando vence.

## Límites del gate

Todavía quedan la entrega real de correo y configuración de dominio, la aprobación de apps/credenciales, validación de conexiones de cada proveedor, S3/backup y restore de producción, gestión de usuarios/roles más allá del workspace de un propietario, RLS y pruebas de seguridad externas. No confundir los tests de fixtures con una prueba de producción.
