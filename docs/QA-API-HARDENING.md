# Auditoría del backend HTTP

Base anterior PR #2: `9e793f7e527470f58f7e5d78a998cc8cb833c6de`. Se ejecutó la batería de los ocho primeros casos contra el source de API exacto anterior (restaurado temporalmente), con NestJS compilado y HTTP real en loopback. **0/8 PASS, 8/8 FAIL**. Para Host se usó el cliente HTTP nativo, que preserva el encabezado real (Fetch puede modificarlo).

| Caso rojo | Resultado anterior | Corrección |
| --- | --- | --- |
| API-QA-01 | Host externo aceptado en /health | Restringir autoridad a localhost/127.0.0.1 y puerto válido |
| API-QA-02/03 | Acceso de navegador con Origin externo o metadata cross-site no bloqueado en lectura | Restricción local en todos los métodos, no sólo POST |
| API-QA-04 | Tipo no JSON respondía error genérico 400 | 415 UNSUPPORTED_MEDIA_TYPE |
| API-QA-05/06 | Charset/encoding no admitido devolvían un código interno engañoso | 415 con código y mensaje estables, sin cuerpo original |
| API-QA-07 | Confirmación anterior a la ventana se aceptaba para un lote nuevo | Ventana de 15 min en demo; conservar replays idempotentes exactos |
| API-QA-08 | Cabecera X-Powered-By en respuesta | Desactivar cabecera de framework |

Se añadieron ocho casos de control adicionales: replay que cruza vencimiento pero no crea otro lote nuevo, conflicto de clave concurrente, capacidad de 200 (nuevo sobre límite bloqueado y replay/conflicto siguen correctos), autoridad loopback y X-Forwarded-Host, gzip, JSON UTF-8 Unicode, cuerpo vacío y recuperación de una key tras petición inválida.

## Evidencia

API 39/39 pruebas HTTP, incluyendo los 16 casos nuevos y un caso adicional de cabeceras protectoras; los ocho fallos de base ahora pasan. Las pruebas comprueban el contrato del backend local, no una exposición remota de producción. La ventana de consentimiento es un guardrail del prototipo; proveedor/autoridad real requieren consentimiento autenticado y auditado en servidor. El backend sigue sin OAuth ni sesiones reales, storage, Postgres o conexión con el panel; no debe exponerse a Internet.

## Reproducir

```bash
npm run test:api
npm run test:all
npm run test:browser
```

Los resultados de suite completa y GitHub Actions se registran por separado en PR. No se enviaron videos ni datos a terceros.
