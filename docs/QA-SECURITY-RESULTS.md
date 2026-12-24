# QA y controles de seguridad — 24/12/2026

## Evidencia local

- API HTTP: 39/39, incluye 17 nuevos casos (8 rojos reproducidos inicialmente y otros de control). API local: Host, Origin, cross-site, JSON/charset/encoding, expiración del consentimiento, replay idempotente, capacidad, errores seguros y headers.
- Dominio: 49/49.
- Web lógico: 40/40.
- Playwright Chromium: 32/32, con dos nuevos casos anti-framing/privacidad (los 30 previos siguen aprobados).
- Seguridad del repositorio: 5/5 tests de scanner/preflight, acciones fijadas por SHA, QA local sin tokens de redes. npm audit de dependencias productivas de api y web: 0 vulnerabilidades reportadas por el registro en la consulta local.
- **165/165 tests locales**. Build Next.js/TypeScript OK, documentación validada. CI corre las mismas suites, más npm audit (alta/crítica); su resultado se registra en el PR.

**Regresiones adicionales:** API-QA-17 (falta de cabeceras protectoras en respuesta JSON), QA-SEC-01 (cabeceras ausentes en la web) y QA-SEC-02 (la app podía mostrarse dentro de un iframe local). Se observó la interfaz «Nueva publicación» dentro del iframe de prueba antes de la corrección. Tras establecer CSP frame-ancestors y X-Frame-Options, Chromium reporta bloqueo efectivo del frame y las tres pruebas pasan. Junto a los ocho casos base de API, son 11 fallos de criterio reproducidos en esta ronda. No se incluye como fallo el intento de test donde faltaba el ejecutable Chromium: la reproducción se hizo nuevamente con navegador operativo.

## Ajustes de GitHub verificados

En el repositorio público se habilitaron:
- Dependency graph y Dependabot alerts.
- Malware alerts para dependencias.
- Private vulnerability reporting.
- Secret Protection (sin licencias adicionales) y Push protection.
- Configuración por defecto de CodeQL para JavaScript/TypeScript, runner estándar, por PR/push a main y semanal. El primer análisis terminó exitosamente; una revisión de las rutas señaló dos alertas relacionadas con vista previa de files. Consultar [endurecimiento de vista previa](QA-MEDIA-PREVIEW.md); las alertas se verifican por separado contra el candidato y main.

No se habilitaron actualizaciones automáticas de dependencias, auto-merge ni nuevos escáneres de IA de pago. Los logs de CI no contienen credenciales de proveedores; las pruebas usan simulación local de SocialPublish.

## Límites

Preflight por patrones y npm audit no son pruebas exhaustivas. La CSP de frontend restringe orígenes de recursos y embedding, sin nonce de scripts por el momento; el gate de producción cubre CSP estricta y HTTPS. Las pruebas de browser no verifican OAuth real, gestión de secretos, aislamiento de usuarios en DB real ni integración con terceros. Consultar [modelo de amenazas](SECURITY-THREAT-MODEL.md) y [gate del MVP](ONBOARDING-MVP-GATE.md).
