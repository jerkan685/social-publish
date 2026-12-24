# TikTok: registro, pruebas y revisión

Fecha de verificación de documentación: 24/12/2026. Este checklist es una guía de preparación, no una solicitud enviada ni una garantía de aprobación. No se han registrado credenciales ni conectado cuentas reales.

## 1. Registro y entorno de prueba

- Cuenta en [TikTok for Developers](https://developers.tiktok.com/), Manage Apps y registrar SocialPublish como web app. Usar un nombre/descripción que expliquen el producto sin insinuar afiliación con TikTok.
- Obtener Client Key y Client Secret de la app. El secreto nunca se introduce en el front ni GitHub; guardar en el sistema de secretos del backend, separado para prueba y producción.
- Configurar dominio HTTPS y redirect OAuth exacto, seguridad, URLs y verificación de propiedad según los requisitos del producto. Para uso de PULL_FROM_URL hay que presentar URLs/hosts verificados; preferir carga de archivo cuando corresponda.
- Añadir Login Kit y Content Posting API, seleccionar sólo scopes necesarios: video.upload (borradores) y/o video.publish (Direct Post). Cada usuario tiene que autorizar su cuenta; separar completamente Instagram y Facebook.
- Utilizar sandbox de TikTok y cuenta propia elegible; validar autorización, acceso, expiración/revocación, creator info, descarga o upload, estado y resultado.

## 2. UX obligatoria antes de Direct Post

- Mostrar claramente el perfil al que se enviará contenido y consultar Creator Info vigente; desplegar opciones de privacidad disponibles y no preseleccionar privacidad por el usuario. Mostrar opciones de interacción y disclosures si aplican.
- Dejar que se revise el video y se edite el texto. Consentimiento explícito previo a la transferencia; enlace de condiciones del proveedor cuando aplique. Permitir cancelar antes de iniciar.
- Comunicar procesamiento y estados; no representar envío aceptado como post visible.
- Los borradores requieren video.upload autorizado y que el usuario termine el post en TikTok. Hasta aprobar la auditoría de Direct Post, las publicaciones directas se restringen a privado, con restricciones de cuenta/uso. No anunciar publicación pública si falta acceso.
- Asegurar que el uso sea una experiencia legítima de gestión de contenido para creadores/usuarios autorizados, no una herramienta interna exclusiva para cuentas administradas por el propio desarrollador. No usar automatización de navegador ni vías no oficiales.

## 3. Preparar la revisión de la aplicación

- MVP web funcional, dominio visible y coincidente con el registrado. Política de privacidad y términos públicos, visibles sin abrir menús. Identificar proveedores, uso de datos y permisos, revocación/eliminación, contacto y retención conforme a la implementación real; no prometer prácticas que aún no existen.
- Describir en la solicitud para qué se usa cada producto y alcance concedido.
- Grabar al menos un video (el portal admite hasta 5 de 50 MB por archivo a esta fecha) de la integración actual en el website registrado, usando sandbox para una app que nunca fue aprobada, desde conectar la cuenta y consentimiento hasta recibir/consultar estado del video. No usar sólo mockups ni simular éxito de red.
- Completar App Review cuando la versión esté funcional y lista para evaluación, no meter datos de producción ni credenciales en capturas o grabaciones.
- Una vez probada la integración con Content Posting API, pedir la auditoría de Direct Post desde el portal según instrucciones de TikTok. Que el repositorio sea público o la app esté registrada no sustituye su aprobación; hasta que esta exista, mantener el modo adecuado y las restricciones del proveedor.

## 4. Fuentes oficiales

- [Registrar una app](https://developers.tiktok.com/docs/en/getting-started-create-an-app)
- [App Review Guidelines](https://developers.tiktok.com/docs/en/app-review-guidelines)
- [Direct Post y auditoría](https://developers.tiktok.com/docs/en/content-posting-api-get-started)
- [Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-overview)
- [Content Sharing Guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines)
- [Configuración de desarrollo](https://developers.tiktok.com/docs/en/set-up-development-configuration)
- [Preguntas sobre revisión](https://developers.tiktok.com/docs/en/getting-started-faq)

Volver a validar los requisitos y scopes antes de solicitar aprobación, pues las políticas pueden cambiar.
