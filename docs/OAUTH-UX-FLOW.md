# Flujo de vinculación de cuentas desde el panel (diseño)

Estado: diseño del próximo incremento. La pantalla Cuentas actual es demostrativa; no se ha creado una app de Meta/TikTok ni enlazado cuentas.

1. En Cuentas, mostrar tarjeta por red con estado (sin conectar, autorización en curso, elegir cuenta, conectada, requiere reconexión, revocada). Botón Conectar sólo cuando la configuración oficial del proveedor y los permisos estén disponibles.
2. Front llama al API autenticado para comenzar OAuth. Backend fija usuario/workspace, proveedor, redirect, state aleatorio de uso único, expiración y PKCE cuando la plataforma lo soporta. Devuelve sólo la URL oficial de autorización permitida.
3. Redirección top-level (preferir sobre popups bloqueables); el usuario inicia sesión y autoriza en la página oficial del proveedor. SocialPublish jamás solicita contraseñas de las redes ni cookies de sesión.
4. Callback al backend valida state, usuario/workspace, nonce/flujos, errores y permisos; intercambia el código en servidor con secreto server-side. Cifra tokens y devuelve al panel con un ID de conexión opaco, nunca el token ni el código.
5. Presentar cuentas elegibles devueltas por el proveedor: Instagram profesional, páginas Facebook administrables y TikTok autorizado. **Decisión de producto (24/12/2026): tres flujos independientes, incluso Instagram y Facebook aunque sean de Meta.** No agrupar sus autorizaciones ni dar por hecho que las cuentas están asociadas. Cada conexión tiene su propia identidad, scopes, ciclo de tokens, revocación y reautorización.
6. Confirmar destino e identidad visible. Preflight del compositor consulta capacidades/estado de cada conexión. Si autorización caduca o se revoca, bloquear nuevos jobs de esa cuenta y mostrar Reconectar. Desconectar requiere confirmación y bloquea envíos posteriores; nunca supone borrar publicación existente.
7. Al seleccionar un video, preview local → carga privada autorizada → validación/variantes → texto específico por red → revisión exacta de cuenta, contenido y opciones → acción explícita de publicar. API crea lote y jobs idempotentes, responde 202. Worker hace el envío por plataforma. El panel actualiza los resultados por polling/SSE autorizado.
8. TikTok: mostrar opción de borrador/continuar en TikTok sólo con los permisos correspondientes. Direct Post público únicamente si el producto y cuenta son elegibles, auditoría aprobada, creator_info vigente, privacidad/interacciones/disclosures seleccionados por la persona y consentimiento explícito. Nunca indicar que el borrador es publicado.
9. Si una red falla, no repetir las otras: error específico, reconexión/ajuste o reintento sólo cuando se conoce que no produjo efecto. Si la confirmación se perdió, estado incierto y reconciliación.

## Criterios QA del flujo (planificados)

- Usuario cancela permiso, redirect incompleto, state inválido/vencido/repetido, cuenta incorrecta, OAuth de otra workspace, callback sin sesión.
- Scope insuficiente, dos páginas disponibles, Instagram no profesional, conexión revocada, token vencido, refresh concurrente, provider 429.
- Cero secretos/URLs con credenciales en el navegador, storage local, logs o historial.
- Separar autorización OAuth de consentimiento para publicar. Linkear una cuenta jamás dispara publicaciones.
- Conectar, revocar o reconectar Instagram no cambia Facebook ni TikTok; comprobar lo mismo para cada permutación de las tres redes.
- Pruebas de proveedores oficiales solamente con credenciales propias, cuentas autorizadas y alcance permitido.
