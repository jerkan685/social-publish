# Persistencia PostgreSQL de la demo — 24/12/2026

## Qué cambia ahora

El API NestJS local admite una opción de almacenamiento **PostgreSQL 17.12 real**, además del modo memoria predeterminado. Persiste exclusivamente el resultado de cada lote ficticio y el hash del payload aprobado para replays idempotentes. No almacena nombres de cuenta reales, captions, bytes de video, tokens ni secretos de proveedor. No existen llamadas externas ni publicación real. El panel web opera independientemente por defecto; la [demo conectada opcional](CONNECTED-DEMO.md) utiliza este almacenamiento por un gateway local. El despliegue multiusuario requiere sesión y autorización. Esta entrega no sustituye la cola, leases, almacenamiento de medios, autorización/RLS ni modelo de producción.

## Arranque integrado local con Docker

Requisito adicional: Compose >=2.24.4 para el override de redes `!reset`. Crear un directorio privado y un secreto nuevo **solo en el equipo local**. Este comando Node no sobrescribe un secreto existente y no imprime su valor:

```bash
node -e "const fs=require('node:fs');const c=require('node:crypto');fs.mkdirSync('.local-secrets',{recursive:true,mode:448});fs.writeFileSync('.local-secrets/demo-db-password',c.randomBytes(32).toString('hex'),{flag:'wx',mode:384})"
```

En Linux/macOS, el archivo debe ser legible por los UIDs de contenedor (los secrets locales de Compose son bind mounts); mantener el directorio privado y dar lectura al archivo únicamente a través del directorio:

```bash
chmod 700 .local-secrets
chmod 444 .local-secrets/demo-db-password
```

En Windows/Docker Desktop, preservar el ACL privado de la carpeta del usuario. Si ya existe el archivo, conservarlo; no regenerar la contraseña de un volumen existente. `.local-secrets` y `demo-db-password` se excluyen del contexto, de Git y del preflight de seguridad.

```bash
docker compose -f compose.yaml -f compose.persistence.yaml up --build -d --wait
docker compose -f compose.yaml -f compose.persistence.yaml ps
docker compose -f compose.yaml -f compose.persistence.yaml exec -T api node -e "fetch('http://127.0.0.1:3001/v1/health').then(r=>r.json()).then(console.log)"
```

Web sigue accesible únicamente en `http://127.0.0.1:3000`; API y PostgreSQL tienen una red interna propia, no tienen puertos publicados y web **no** se conecta a esa red. La API sigue ligada a loopback de su contenedor. El volumen `demo_db_data` conserva resultados al reiniciar. `docker compose -f compose.yaml -f compose.persistence.yaml down` detiene sin borrar el volumen; no usar `down -v` salvo que se decida explícitamente descartar los datos locales. El modo predeterminado `docker compose up` sigue sin base de datos y sin interfaz de API pública.

Para ejecutar fuera de Docker, setear `SOCIAL_PERSISTENCE=postgres`, `SOCIAL_DB_HOST=127.0.0.1`, `SOCIAL_DB_PORT`, `SOCIAL_DB_NAME`, `SOCIAL_DB_USER` y `SOCIAL_DB_PASSWORD_FILE` con la ubicación absoluta del archivo. Crear la base dedicada previamente. No configurar una base externa: esta demo admite solo loopback o el nombre de servicio privado `db`. El arranque falla de forma segura si falta la configuración, la migración cambió o la DB no está disponible; nunca retrocede a memoria silenciosamente.

## Garantías y límites

- Migración SQL versionada con checksum y bloqueo transaccional de schema. No modifica ni borra tablas ajenas. El rol propietario de la base demo permite inicialización local; en producción separar rol de migración y rol de runtime, privilegios mínimos y RLS.
- Clave primaria `(workspace_id,idempotency_key)` y restricción única `(workspace_id,batch_id)`. Bloqueo advisory transaccional por workspace y comprobación de capacidad (200 lotes) en la misma transacción que la inserción. Cada transacción usa exclusivamente el cliente `pg` reservado. La DB siempre devuelve el lote canónico, aun al repetir tras reiniciar procesos; distintas cargas con la misma clave obtienen 409. El hash incluye el snapshot normalizado; no guarda el texto de la aprobación. El API local siempre obtiene su workspace fijo del servidor, no de campos de usuario. `GET /v1/demo/publications?limit=20` ofrece historial acotado y cursor opaco para el próximo gateway/cliente; orden estable por fecha UTC (milisegundos) y UUID, sin saltos por empate ni datos de otro workspace. Aislamiento probado en repositorio, no equivale a auth/RLS implementada.
- La nueva confirmación caduca luego de 15 minutos; un replay exacto de una clave ya aceptada se permite, sin repetir efectos. Si no hay capacidad o falla la DB, estado HTTP 503 con código seguro; no se interpreta un fallo como éxito. Una fila inconsistente falla cerrada y la proyección no devuelve campos adicionales.
- Pool de 4 conexiones, timeouts acotados, rollback y liberación segura. No exponer contraseñas, DSNs, raw SQL ni payload en mensajes. Los datos de prueba/lectura del usuario se conservan localmente; la demo no se debe exponer en Internet. **Nunca** introducir una llamada de proveedor dentro de esta transacción de simulación; el worker productivo requiere cola transaccional, lease/fencing y reconciliación fuera de ella.
- PostgreSQL oficial 17.12 fijado por digest, autenticación SCRAM, sin publicar DB, secreto montado. La imagen oficial inicializa el volumen y ejecuta el servidor como postgres; el rootfs de API/DB y permisos se comprueban en Docker QA. Revisar actualizaciones de la base y dependencias regularmente.

## QA y evidencia

Candidato local: regresiones de aplicación 215/215 (49 dominio, 46 API HTTP/almacenamiento, 68 web, 6 seguridad, 46 Playwright/HTTP); 14/14 PostgreSQL real adicionales, 229 pruebas en total. Build TypeScript/Next y documentación, `npm audit --omit=dev` sin vulnerabilidades reportadas.

- `npm test` API conserva las regresiones HTTP de main y suma tests de memoria reproducible, validación de vistas y configuración de secretos. `npm run test:postgres` requiere una base **desechable** llamada exactamente `socialpublish_test` por seguridad; define `SOCIAL_TEST_DB_NAME`, `SOCIAL_TEST_DB_USER`, `SOCIAL_TEST_DB_PORT` y `SOCIAL_TEST_DB_PASSWORD_FILE`. La prueba no usa tokens externos; únicamente el PostgreSQL local de pruebas.
- 14/14 integración real en PostgreSQL 17.12 instalado temporalmente desde paquete Debian oficial: migración concurrente/checksum, replay después de reiniciar cliente/app, 24 solicitudes paralelas y conflicto interprocesos, aislamiento, expiración, validación previa, capacidad concurrente, hash/minimización, corrupción, HTTP real, fallo de DB, rollback ante cambio de migración y paginación de historial aislada. Prueba adicional: el proceso PostgreSQL y el entry point real de la API se reiniciaron y los GET/replay exactos permanecieron correctos. No se probaron redes sociales.
- Compose CLI v5.8.1 confirmó sintaxis y configuración resultante: runtime, dev y override persistente; solo web publica puerto, DB y API comparten red interna. Docker Engine no disponible localmente: el workflow Docker QA construye los tres modos y verifica los reinicios de contenedores en CI.
- Workflow QA tiene nuevo job PostgreSQL de integración con DB desechable y credencial sintética de CI, no un secreto de cliente; GitHub Actions read-only, sin despliegues. Docker QA usa secreto temporal generado y elimina solo volumen efímero de CI. Ninguno publica imágenes ni contenido de redes.

Referencias: [PostgreSQL 17](https://www.postgresql.org/docs/17/), [bloqueos transaccionales](https://www.postgresql.org/docs/17/functions-admin.html), [node-postgres transacciones](https://node-postgres.com/features/transactions), [política de versiones soportadas](https://www.postgresql.org/support/versioning/).

## Próximo bloque

App auth y workspace autorizado, evolucionar el gateway local ya disponible a sesión/CSRF ligada al usuario sin puerto público de backend; implementar persistencia transaccional productiva de snapshots y jobs; luego S3/FFmpeg y OAuth oficiales. Las métricas reales esperan cuentas y permisos confirmados.
