# SocialPublish

Gestiona un mismo video para Instagram Reels, Facebook Reels y TikTok desde un panel. Cada destino conserva su propio texto, consentimiento, configuración y resultado.

**Estado: prototipo funcional en simulación local.** El panel Next.js, la API NestJS y el dominio prueban partes del flujo con datos ficticios; aún no están unidos en un flujo productivo. No hay OAuth ni envíos reales; el API tiene persistencia PostgreSQL opcional para resultados de simulación, no para datos productivos. TikTok se maneja como borrador en la demo; el Direct Post público requiere elegibilidad y auditoría de TikTok.

## Empezar

Requiere Node.js 24 (las aplicaciones tienen dependencias fijadas y lockfiles independientes).

```bash
npm run install:apps
npm run dev:web
```

Abrir http://localhost:3000. En la primera visita aparece una guía de cuatro pasos con selección independiente por red; es opcional, recuerda el progreso en este navegador y se puede reabrir desde Guía de inicio. Seleccionar un video propio desde el equipo, editar textos, elegir destinos, revisar consentimiento y simular publicaciones. Los datos de la demo son ficticios; no se suben videos a ninguna red.

En otra terminal para ejecutar la API local de referencia:

```bash
npm run start:api
```

Ver http://127.0.0.1:3001/v1/health. Documentación de [API local y ejemplo](apps/api/README.md). La API no se debe exponer a Internet.

## Docker

```bash
docker compose up --build -d --wait
```

Abrir http://127.0.0.1:3000. El runtime mantiene la API de simulación aislada y no publica su puerto. Ver [Docker: desarrollo, seguridad y smoke tests](docs/DOCKER.md) para el modo watch y diagnóstico.

## QA local

```bash
npm test          # dominio TypeScript
npm run demo      # simulación sin redes
npm run test:api  # compilación y HTTP real en loopback
npm run test:web  # pruebas del frontend
npm run build:web # Next.js producción
npm run test:all  # dominio, API, web, build, documentación y security preflight
npm run test:browser # E2E Chromium; requiere FFmpeg y navegador instalado tras build web
```

Para E2E, si no se usa el Chromium administrado por Playwright, configurar `CHROMIUM_PATH` con un ejecutable compatible; ver [comandos y requisitos del frontend](apps/web/README.md). GitHub Actions QA autorizado en este repositorio público: pruebas locales en cada PR (también ramas apiladas) y push a main, sin credenciales de proveedor ni despliegue. La matriz QA distingue pruebas ejecutadas, simulación y requisitos pendientes. No registrar tokens, medios de clientes ni secretos en el repositorio.

## Arquitectura y decisiones

- Monorepo TypeScript, front Next.js/React, API NestJS y worker independiente.
- PostgreSQL de demo opcional para resultados e idempotencia; modelo de datos/cola transaccional de producción pendiente; almacenamiento de objetos S3 compatible, FFmpeg aislado.
- Integraciones oficiales con adaptadores desacoplados. No automatizar navegadores ni simular publicación real. 
- Instagram, Facebook y TikTok reciben tareas independientes, sin prometer publicación atómica ni exactamente una vez fuera de nuestro sistema.
- TikTok Direct Post público depende de auditoría y elegibilidad; hasta entonces, borrador autorizado o exportación manual.

## Documentación y skills del repositorio

- [Plan maestro y backlog](docs/MASTER-PLAN.md)
- [Arquitectura](docs/ARCHITECTURE.md)
- [Persistencia PostgreSQL local](docs/PERSISTENCE-DEMO.md)
- [Estado de implementación y límites](docs/IMPLEMENTATION-STATUS.md)
- [Integraciones y limitaciones oficiales](docs/PLATFORM-APIS.md)
- [Plan QA y casos de prueba](docs/QA-TEST-PLAN.md)
- [Evidencia de pruebas de la primera entrega](docs/QA-RESULTS.md)
- [QA posterior al PR #1](docs/QA-POST-PR1.md)
- [Flujo OAuth del panel](docs/OAUTH-UX-FLOW.md)
- [Onboarding y criterios de cierre del MVP](docs/ONBOARDING-MVP-GATE.md)
- [Métricas y plan de integraciones de lectura](docs/ANALYTICS.md)
- [QA del onboarding](docs/QA-ONBOARDING.md)
- [Auditoría ampliada de Playwright](docs/QA-PLAYWRIGHT-EXPANSION.md)
- [QA y seguridad de la API local](docs/QA-API-HARDENING.md)
- [Checklist de registro y revisión de TikTok](docs/TIKTOK-REVIEW-CHECKLIST.md)
- [Seguridad, amenazas y gates](docs/SECURITY-THREAT-MODEL.md)
- [QA de seguridad](docs/QA-SECURITY-RESULTS.md)
- [Endurecimiento de vista previa](docs/QA-MEDIA-PREVIEW.md)
- [Revisión de seguridad Next.js](docs/NEXT-SECURITY-REVIEW.md)
- [Reportar vulnerabilidades de forma privada](SECURITY.md)
- [Errores, reintentos y reconciliación](docs/ERROR-HANDLING.md)
- [Procedimientos operativos](docs/OPERATIONS-RUNBOOK.md)
- [Roadmap inicial](docs/ROADMAP.md)
- [AGENTS.md / skills](AGENTS.md)

Próxima fase: persistencia transaccional de producción, cuentas y OAuth, unir panel/API, y probar adaptadores reales con cuentas de prueba autorizadas. La aprobación de publicación externa se obtiene antes de cualquier prueba que produzca efectos reales.

### Demo conectada (opcional y solo local)

El frontend puede usar el historial persistente de la API mediante un gateway privado. Ver [guía de demo conectada](docs/CONNECTED-DEMO.md). No es un despliegue público ni una integración real con redes.

### Cuentas y sesiones locales (opcional)

Ver [autenticación de demo](docs/AUTH-DEMO.md): registro, login, historial por workspace y cierre de sesión. No es un servicio expuesto ni OAuth real.
