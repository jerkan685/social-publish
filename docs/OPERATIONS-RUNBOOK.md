# Recuperación operativa e incidentes — guía inicial

Procedimiento para cuando existan worker, persistencia y proveedores reales. Estado: plan; no afirma que existan alertas, endpoints o dashboards operativos. La clasificación de errores/códigos, reintentos y transiciones se define en [ERROR-HANDLING.md](ERROR-HANDLING.md); no modificar ambos contratos de forma incompatible.

## Evidencia y seguridad

No ejecutar un reenvío, unlink, purge, delete, revoke, restore a producción ni publicar media real en nombre del usuario sin permiso correspondiente. Antes de actuar registrar fecha/hora UTC, referencia interna de publicación/destino/job, conexión pseudonimizada, último stage confirmado, external ID donde exista, versión, intentos/lease, motivo safe y estado de siblings. No copiar token, secret, código OAuth, signed URL, raw caption/media ni cuerpos completos de proveedor a incidentes.

## Prioridades y procedimiento común

- **Sev 1:** posible envío incorrecto/duplicado, fuga de acceso, secretos expuestos, abuso de publicación o pérdida de integridad. Pausar nuevos envíos del tenant/conector afectado, preservar evidencia, avisar al responsable y acordar mitigación.
- **Sev 2:** provider outage, lotes bloqueados, cola/lag altos, retries agotados; contener el stage/conector, mantener otras redes si sanas.
- **Sev 3:** UI/datos desactualizados o error recuperable sin efecto externo incierto; corregir, reprobar, comunicar alcance.

1. Triage contador de jobs por stage/edad, latencia y fallos por provider, permisos/expiry, disponibilidad de storage/DB, SHA/size metadata y errores sanitizados. Distinguir efecto remoto y estado local.
2. Contención selectiva: pausar nuevos targets o un tipo de job sin invalidar publicaciones confirmadas. Mantener read/poll donde seguro. No liberar leases de un stage irreversible para forzar un nuevo envío.
3. Verificar últimos receipts, eventos y remote status con consulta autorizada. Si falta ID, probar evidencia verificable soportada por proveedor; nunca crear post de prueba en una cuenta real para diagnosticar. Si no se puede concluir, conserva UNCERTAIN y ofrece intervención/manual.
4. Corregir causa con regresión; ejecutar en staging/local sintético antes de aplicar. Para migración, probar copia de datos sanitizados y backup/restore.
5. Reanudar trabajos definitivamente seguros con su misma identidad y aprobación vigente; procesar por lotes pequeños, medir y observar. Reconectar/reconfirmar si cambió conexión o payload.
6. Cerrar: resumen de afectados, qué se comprobó, acción exacta, test regresión, restauración/guardrail y cualquier resultado sin resolución. Evitar prometer "todo resuelto" si quedan destinos inciertos.

## Matriz de respuesta

| Síntoma | Acción inmediata | Condición de recuperación |
| --- | --- | --- |
| Aumenta uncertain post-publish | Pausar etapa no idempotente afectada; recopilar remote IDs y correlaciones. | Confirmar proveedor o mantener acción requerida; 0 nuevos efectos duplicados. |
| 401/invalid grant/revoked | Suspender nuevos envíos para conexión y revisar refresh; no repetir grant indefinidamente. | Reautorizar por usuario y validar scopes/consent; reconciliar pendientes antiguos antes de reenvío. |
| 429/cap | Respetar ventana/límites por provider/cuenta; no saturar con polling. | Próximo intento en horario válido, cola recuperándose sin bypass. |
| Worker crash/lease expiry | Verificar stage durable y fencing; no reencolar ciegamente las etapas irreversibles. | Jobs idempotentes reanudados; stage ambiguo reconciliado o congelado. |
| Subida falla o ffprobe cuelga | Cancelar decoder bajo límites; limpiar temporales/archivos huérfanos no activos. | Original válido y proceso probado; preflight listo sin alterar asset. |
| Webhook flood, falsificación, late event | Validar auth y event identity; acotar ingest y preservar valid events. | Sin replay, sin downgrade de final, pruebas de duplicate/timing. |
| Acceso cross-tenant o secreto filtrado | Cortar acceso afectado; preservar logs sanitizados; rotación/revocación bajo permiso necesario. | Evidencia de aislamiento, nueva credencial segura, revisar exposición y seguir política incidente. |
| DB failover/restore | Pausar outbound, hacer restore controlado e inspeccionar estado previo/post. | Reconciliar efectos externos antes de activar envíos; no restaurar snapshot antiguo y reproducir automáticamente. |
| Interfaz indica publicado incorrectamente | No hacer envío; contrastar estado remoto confirmado; corregir proyección/UI. | Estado visible y logs coinciden, draft y uncertain no verde. |

## Checklist para cierre

- [ ] Estado real por red/destino confirmado o incierto indicado; otros resultados no duplicados.
- [ ] Cambios y evidencia están auditados sin secretos; tester reprodujo defecto y retest.
- [ ] Cualquier acción externa requirió autorización; estado de permisos/flag coincide.
- [ ] Incidente P0 cerrado o feature permanece deshabilitada; métricas/alertas actualizadas cuando existan.
- [ ] Responsable y usuario conocen lo que falta; no afirmar que rollback local deshizo publicaciones externas.
