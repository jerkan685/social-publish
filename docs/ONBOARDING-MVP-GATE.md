# Onboarding y cierre del MVP

## Experiencia inicial

1. Bienvenida: explicar una carga, tres redes y control del usuario.
2. Redes: permitir seleccionar preferencias independientemente; Instagram, Facebook y TikTok tienen identidades, permisos y OAuth separados. Seleccionar preferencia no vincula una cuenta. La guía demo no ofrece login porque los proveedores no se han configurado.
3. Primer video: mostrar el proceso de carga, personalización por destino, revisión/consentimiento y seguimiento de estados.
4. Final: mostrar qué redes se prefirieron y entrar al panel. Se puede completar con cero destinos, saltar o volver a la bienvenida desde Guía de inicio. El navegador conserva el progreso demostrativo (localStorage), sin credenciales ni identificadores reales de cuenta. Reabrir/volver no borra un borrador actual.

En modo real, las tarjetas podrán iniciar cada flujo OAuth oficial individual después de comprobar configuración y permisos. Vincular una cuenta y consentir una publicación son acciones diferentes. La experiencia jamás debe afirmar conexión real ni publicación por una simulación.

## Condición obligatoria para declarar MVP cerrado

Los [gates de seguridad](SECURITY-THREAT-MODEL.md) forman parte de esta condición.

Se acordó el 24/12/2026: una vez completada la funcionalidad, validar con **unit tests, integration tests y recorridos E2E**, no sólo mocks o un build exitoso. No declarar MVP funcional hasta que los criterios P0/P1 aplicables del [plan maestro](MASTER-PLAN.md) y [matriz QA](QA-TEST-PLAN.md) tengan evidencia. Las pruebas de hoy se limitan al prototipo.

| Nivel | Qué validar en el MVP funcional | Gate |
| --- | --- | --- |
| Unitario | dominio, validación media/copy, estado por red, selección de privacidad, concurrencia local, error/reintento, idempotencia, reglas de onboarding, DTO y permisos | 100% de casos críticos P0/P1 aplicables PASS, sin fallos omitidos |
| Integración | API NestJS con PostgreSQL real/migraciones; constraints de workspace; transacciones, jobs/restart/leases/fencing, storage privado y validación FFmpeg; servicio OAuth con provider sandbox/mock HTTP según contrato; webhooks autenticados y dedupe | aislamiento entre tenants y recuperación de fallos medidos, prueba de adaptadores por fase y status |
| E2E | onboarding → auth por red → conectar/reconectar/revocar → cargar video → adaptar → confirmar → progreso → resultado parcial y retry seguro, UI/API integradas y cuentas de prueba | desktop, móviles, flujos de error y rechazo sin publicaciones duplicadas |
| Proveedor real autorizado | cuentas de prueba propias elegibles, video propio, Meta permisos e ID remoto visible; TikTok borrador o Direct Post sólo si acceso y auditoría lo permiten | evidencia del estado real; si la aprobación no se logra, sólo habilitar exportación/borrador permitido y no prometer direct público |
| Operación | reinicio, backup/restore, límites, seguridad, tiempos, privacidad, eliminación y salida segura | sin defectos de corrupción, duplicación o exposición de credenciales |

Cada PR mantiene sus regresiones locales. En el repositorio público el workflow QA corre dominio, API, web, build, documentación y browser con permisos `contents: read` y credenciales de checkout no persistidas. Nada de secretos de redes, publicación o despliegue en CI. El workflow no representa una prueba de integración con cuentas reales hasta implementar y autorizar esos entornos.

## Aceptación del onboarding (prototipo)
- Primera visita muestra bienvenida, reload conserva paso/selección.
- Tres redes seleccionables de forma independiente, sin estados falsos de conexión.
- Continuar sin redes, volver, saltar, reabrir y regresar al editor sin perder el contenido.
- Accesibilidad de teclado, 320/390px sin desbordamiento y desktop.
- Datos corruptos del almacenamiento recuperan una guía nueva, sin copiar credenciales ni campos extra.
