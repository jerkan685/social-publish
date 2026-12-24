# Docker — SocialPublish local

## Requisitos y arranque

Docker Engine con BuildKit o Docker Desktop (Linux containers), Compose v2.22 o posterior para el modo `watch`. No necesitas Node ni FFmpeg instalados en tu PC para arrancar los contenedores de la demo. Linux/amd64 y Linux/arm64: la imagen base usa un manifiesto multi-arquitectura; validar cada plataforma en su runner antes de afirmar compatibilidad total.

Desde la raíz del repositorio:

```bash
docker compose up --build -d --wait
docker compose ps
```

Abrir `http://127.0.0.1:3000` (o configurar `SOCIAL_WEB_PORT` con un puerto libre). Ambas apps tienen healthchecks. Para consultar la API **desde su contenedor aislado**:

```bash
docker compose exec -T api node -e "fetch('http://127.0.0.1:3001/v1/health').then(r=>r.json()).then(console.log)"
```

Este es un runtime de producción de las **apps de demostración**, no un despliegue productivo del servicio. El frontend sigue simulando localmente, sin conexión al API; el API no tiene autenticación real y en la configuración base es memoria sin red externa; solamente admite loopback. Existe un override aislado de [persistencia local](PERSISTENCE-DEMO.md), sin exponer la base. No se publica su puerto. Un cliente externo no debe conectarse a este API antes de implementar las barreras de autenticación y aislamiento.

## Persistencia opcional

Usar [el override PostgreSQL](PERSISTENCE-DEMO.md) con Compose >=2.24.4, secreto local y volumen privado. No requiere publicar puertos de API ni DB.

## Desarrollo con watch

```bash
docker compose -f compose.yaml -f compose.dev.yaml up --build --watch
```

- Web: Next dev, sincroniza `app/`, `lib/` y `public/`, reconstruye si cambian configuración o lockfile. La caché y las dependencias residen en la imagen/contenedor; no se mezcla `node_modules` de Windows con Linux.
- API: reconstruye cuando cambian fuentes, dominio compartido o manifiestos, manteniendo su aislamiento de red. Sigue compilándose con TypeScript antes del arranque.
- No usar ejecución de desarrollo para publicar el sistema. La configuración de desarrollo permite escritura en el sistema de archivos de web y usa un límite de memoria mayor.

Para detener sin borrar datos de otros proyectos:

```bash
docker compose down
# Si estás usando watch, presiona Ctrl+C y ejecuta:
docker compose -f compose.yaml -f compose.dev.yaml down
```

## Decisiones y límites de seguridad

- Dockerfiles multistage, imagen oficial Node 24 Debian slim fijada por digest; se actualiza intencionalmente con revisión y QA. Caché de npm BuildKit y lockfiles con `npm ci`. No se instala FFmpeg ni storage artificialmente mientras no haya un worker real que los use. PostgreSQL solo se incluye en el override que realmente persiste resultados de demo.
- Web genera el runtime trazado de Next (`standalone`) con archivos estáticos. API compila fuentes y solo copia dependencias productivas y `dist`, no pruebas, fuentes TypeScript, compiladores ni caché de npm. No se usan registros externos de publicación de imágenes.
- Usuario `node` UID 1000, rootfs de solo lectura en runtime, tmpfs acotados, sin capacidades Linux, sin elevación de privilegios, límites de memoria/procesos y logs rotados. La API usa `network_mode: none` por defecto; el override de persistencia la conecta únicamente a una red interna junto a PostgreSQL; el único puerto publicado pertenece a web y está ligado a 127.0.0.1.
- El contexto de build es una lista explícita de fuentes; excluye `.env`, credenciales, llaves, historial Git, binarios multimedia, dependencias locales y outputs. No pasar secretos como `ARG`, incorporarlos al Dockerfile ni usar variables `NEXT_PUBLIC_` para valores privados. Al incorporar servicios reales usar secretos montados o gestor externo, TLS, autenticación, límites y red privada.
- Los datos de producción, cola durable, almacenamiento S3 y worker previstos en [arquitectura](ARCHITECTURE.md) se incorporarán junto con su implementación y pruebas de integración. No levantar contenedores vacíos con contraseñas de ejemplo ni simular persistencia.

## Evidencia local previa al CI

- Compose CLI v5.8.1 verificó las dos configuraciones (`config --quiet`).
- Build standalone Next: HTTP, headers de seguridad y 8 assets estáticos cargaron correctamente desde el runtime trazado. El runtime aislado no resolvió Playwright ni TypeScript.
- Ensayo del build API sin tests y con dependencias solo de producción: se reprodujo `TS1309` al omitir el `package.json` raíz (scope ESM del dominio); se corrigió copiando el manifiesto en el builder. El API compilado arrancó con health de simulación, rechazó un Host no autorizado con 403 y no resolvió TypeScript.
- Medición de directorios locales, **no tamaños de imágenes OCI**: Next standalone 36 MiB frente a 405 MiB de dependencias completas; API prod 22 MiB de dependencias frente a 49 MiB de dependencias completas (código compilado 40 KiB). Los tamaños de imágenes se miden en el smoke de Docker CI.

## Pruebas y diagnóstico

```bash
docker compose config --quiet
docker compose up --build -d --wait
node scripts/docker-smoke.mjs
docker compose logs --tail=100
docker compose down
```

Para modo dev, ejecutar con ambos archivos Compose y `node scripts/docker-smoke.mjs --development`. El smoke real verifica salud, usuario no root, aislamiento/red/puertos, rootfs, headers, carga de los assets SSR, estado de simulación, cierre del optimizador de imágenes de Next y ausencia de compiladores/Playwright en runtime; registra el tamaño real de cada imagen. No es un test de OAuth ni proveedor.

Primera ejecución de Docker CI: los **16/16 smoke checks de runtime** pasaron, con imágenes web 88.3 MiB y API 79.7 MiB. El modo dev reprodujo `EACCES` al crear `/app/.next/dev` porque el montaje tmpfs creó el directorio padre sin permisos para `node`; el Dockerfile prepara `.next/cache` como usuario `node` antes del montaje. La segunda ejecución confirmó la corrección: **16/16 runtime y 14/14 desarrollo**. Web dev 179.7 MiB; API 79.7 MiB.

GitHub Actions `Docker QA` construye ambas configuraciones y ejecuta estos smoke tests sobre contenedores reales; no publica imágenes, no utiliza credenciales de proveedor y no despliega. Ver el resultado en el PR. El Docker daemon no está disponible en el entorno de desarrollo de esta entrega; diferenciar pruebas locales de la validación Docker realizada por CI.

Referencias oficiales: [Docker build best practices](https://docs.docker.com/build/building/best-practices/), [Next standalone output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output), [Compose startup order](https://docs.docker.com/compose/how-tos/startup-order/).
