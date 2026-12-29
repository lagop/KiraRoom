import type { HelpArticle } from '../help-article';

/**
 * Help articles: Reservas online, WhatsApp y avisos, Marketing y fidelización.
 * Written from what the panel and the backend do (see help-article.ts).
 */
export const GROUP_C_ARTICLES: HelpArticle[] = [
  // ───────────────────────── Reservas online ─────────────────────────
  {
    slug: 'compartir-pagina-de-reservas',
    category: 'reservas-online',
    title: 'Cómo compartir tu página de reservas',
    summary: 'Dónde está el enlace de tu página de reservas, su código QR y los carteles y tarjetas para imprimir.',
    pages: ['/dashboard/compartir'],
    keywords: ['enlace', 'link', 'QR', 'Instagram', 'cartel', 'tarjetas', 'pegatinas', 'imprimir', 'comparte tu página'],
    body: `Tu página de reservas es donde tus clientas eligen servicio, profesional y hora desde el móvil. Su enlace, el código QR y el material para imprimir están en Marketing > [Comparte tu página](/dashboard/compartir).

## Enviar el enlace

1. Abre [Comparte tu página](/dashboard/compartir).
2. Pulsa **Copiar** para pegarlo donde quieras, o **Enviar por WhatsApp** o **Enviar por email**.
3. Con **Abrir** ves la página tal como la ven tus clientas.

Ponlo en tu perfil de Instagram, en tu ficha de Google y en tu estado de WhatsApp.

## Código QR e impresos

- **Descargar PNG** o **Descargar SVG**: el SVG es el mejor para imprenta, se amplía sin perder calidad.
- **Imagen para redes**: una imagen con tu enlace para estados y publicaciones.
- **Para imprimir**: Cartel A4, Cartel A5, Tarjetas para clientas (10 por hoja) y Pegatinas (12 por hoja). Se abre una página lista para imprimir o guardar en PDF.
- **QR de cada profesional y de cada servicio**: abren tu página con esa profesional o ese servicio ya elegidos.

## Qué servicios aparecen

Solo los servicios activos que tienen **Reservable online** activado en [Servicios](/dashboard/services). Si quieres que las reservas online entren ya confirmadas, activa **Confirmar automáticamente las reservas online** en [Ajustes](/dashboard/settings), pestaña Servicios; si no, entran como pendientes hasta que las confirmes.`,
  },
  {
    slug: 'recomendar-kiraroom-a-otro-salon',
    category: 'cuenta',
    title: 'Cómo recomendar KiraRoom y ganar un mes gratis',
    summary: 'Dónde está tu enlace para recomendar KiraRoom a otro salón, cuándo llega el mes gratis y cuánto vale.',
    pages: ['/dashboard/recomendar'],
    keywords: ['recomendar', 'mes gratis', 'recomendación', 'invitar a otro salón', 'saldo', 'descuento', 'amiga', 'código'],
    audience: 'owner',
    body: `Si otro salón se da de alta con tu enlace y se queda, tenéis un mes gratis cada uno. El enlace está en Marketing > [Recomienda un salón](/dashboard/recomendar), que solo ve la persona propietaria.

1. Abre [Recomienda un salón](/dashboard/recomendar).
2. Pulsa **Copiar enlace** o **Enviar por WhatsApp**.
3. El otro salón tiene que crear su cuenta con ese enlace: al abrirlo verá que lo recomiendas tú.

## Cuándo llega el mes gratis

Cuando el otro salón paga su primera factura, no al darse de alta. Os llega un email a los dos y se apunta solo: no tienes que pedirlo.

## Cuánto vale

Es una cuota de tu propio plan; en Empresa, la de un local. Se apunta como saldo y se descuenta de tu próxima factura. El otro salón gana una cuota del plan que elija.

## Condiciones

- Necesitas un plan activo cuando el otro salón paga.
- Puedes ganar hasta 12 meses al año.
- No vale para otro salón tuyo: si coinciden el NIF, el email o el teléfono, no se aplica.
- El saldo no se cambia por dinero.

En la misma pantalla ves cuántos salones se han dado de alta con tu enlace, cuántos se han quedado y los meses que has ganado.`,
  },
  {
    slug: 'widget-de-reservas-en-tu-web',
    category: 'reservas-online',
    title: 'Cómo poner la reserva en tu propia web',
    summary: 'Crear el widget de reservas, limitar en qué webs se muestra y pegar su código en la web del salón.',
    pages: ['/dashboard/settings/widget', '/dashboard/compartir'],
    keywords: ['widget', 'insertar', 'código', 'iframe', 'snippet', 'página web', 'wordpress', 'incrustar'],
    audience: 'managers',
    body: `Si tu salón tiene web propia, puedes insertar en ella el widget de reservas: tus clientas reservan sin salir de tu web. Para Instagram o WhatsApp es mejor el enlace de [Comparte tu página](/dashboard/compartir).

## Crear el widget

1. Ve a Ajustes > [Widget para tu web](/dashboard/settings/widget).
2. En **Crear nuevo widget**, escribe un **Nombre interno** (solo lo ves tú).
3. En **Webs donde se puede mostrar**, pon la dirección de tu web, una por línea, con https y sin ruta (por ejemplo https://misalon.com). Si lo dejas vacío, cualquier web podrá mostrar tu widget.
4. Si quieres, elige el color de los botones.
5. Pulsa **Crear widget**.
6. Copia el **Snippet HTML** y pégalo en tu web, o pásaselo a quien te la lleva.

Debajo tienes también la **URL directa** del widget, por si tu web solo admite enlaces.

## Cambiar o quitar un widget

Desde el botón de editar de cada widget puedes cambiar las webs permitidas y limitarlo a algunos servicios o profesionales (sin marcar ninguno, salen todos los reservables). El código que pegaste en tu web no cambia.

Si revocas un widget, deja de funcionar en tu web. Las reservas ya hechas no se ven afectadas.`,
  },
  {
    slug: 'dominio-propio-pagina-de-reservas',
    category: 'reservas-online',
    title: 'Cómo usar tu propio dominio en la página de reservas',
    summary: 'Conectar un dominio que ya tienes con dos registros DNS, y cambiar una vez la dirección de KiraRoom.',
    pages: ['/dashboard/settings/domain'],
    keywords: ['DNS', 'misalon.com', 'web y dominio', 'registro TXT', 'CNAME', 'cambiar dirección', 'subdominio'],
    audience: 'managers',
    body: `En Ajustes > [Web y dominio](/dashboard/settings/domain) ves la dirección de tu página pública y puedes conectar un dominio que ya tengas. KiraRoom no vende dominios: necesitas uno tuyo y acceso a su configuración DNS, en la empresa donde lo compraste.

## Conectar tu dominio

1. En **Tu propio dominio**, escribe el dominio. Se recomienda un subdominio como reservas.misalon.com o www.misalon.com.
2. Pulsa **Guardar**. Aparecen dos registros DNS (tipo, nombre y valor), cada uno con su botón para copiar.
3. Crea esos registros en tu proveedor de dominio. El TXT demuestra que el dominio es tuyo.
4. Vuelve y pulsa **Comprobar ahora**. Los cambios de DNS pueden tardar desde minutos hasta unas horas.

El estado pasa de **Pendiente de verificar** a verificado y, cuando tu página ya se ve en él, a **Activo**. Si la pantalla avisa de que tu página todavía no se mostrará en tu dominio, tu página sigue funcionando en su dirección de KiraRoom.

Los QR que imprimas con tu dominio solo funcionan mientras lo mantengas.

## Cambiar la dirección de KiraRoom

La sección **La dirección de tu web** solo la ve la cuenta propietaria del salón. Se puede cambiar **una sola vez**: durante 12 meses, la dirección anterior lleva a la nueva. Después, actualiza tus enlaces, tarjetas y redes.`,
  },
  {
    slug: 'recepcionista-virtual-y-conversaciones',
    category: 'reservas-online',
    title: 'Cómo funciona la recepcionista virtual y cuándo te avisa',
    summary: 'Qué hace la recepcionista virtual, dónde atiende y qué hacer cuando una clienta pide hablar con el salón.',
    pages: ['/dashboard/conversaciones', '/dashboard/settings/channels'],
    keywords: ['chat', 'asistente', 'IA', 'conversaciones', 'esperan al salón', 'pausar', 'bot', 'chat en mi web'],
    audience: 'managers',
    body: `La recepcionista virtual atiende a tus clientas por chat: responde sobre servicios, precios, equipo y horario, busca huecos libres y, cuando la clienta acepta una hora, crea la cita.

## Dónde atiende

- **Chat de tu página de reservas**: se enciende o se apaga con **Chat en mi web**, en [Ajustes](/dashboard/settings), pestaña Recepcionista.
- **WhatsApp**: cuando conectas el WhatsApp Business del salón.
- **Messenger, Instagram y Telegram**: desde [Canales](/dashboard/settings/channels).

## Cuando necesita al salón

Si una clienta pide hablar con alguien del salón, o la recepcionista no sabe responder, le da el teléfono del salón y la conversación queda marcada en [Conversaciones](/dashboard/conversaciones). Además, la cuenta propietaria y los administradores reciben un aviso en el panel y un email.

1. En [Conversaciones](/dashboard/conversaciones), elige **Esperan al salón**. El número junto al menú cuenta las que esperan.
2. Lee la conversación y contacta con la clienta desde el teléfono del salón: desde aquí no se responde.
3. Pulsa **Marcar como atendida**.

## Atender tú a una clienta

Si prefieres llevar tú una conversación, pulsa **Pausar el asistente en esta conversación**. Sus mensajes se siguen guardando, pero no reciben respuesta automática hasta que pulses **Reanudar el asistente**.`,
  },
  {
    slug: 'cobrar-senal-al-reservar',
    category: 'reservas-online',
    title: 'Cómo cobrar una señal o el pago por adelantado al reservar',
    summary: 'Conectar la cuenta de Stripe del salón y elegir qué servicios piden señal o admiten pago anticipado.',
    pages: ['/dashboard/settings/cobros-online', '/dashboard/services'],
    keywords: ['depósito', 'fianza', 'Stripe', 'cobros online', 'prepago', 'pagar al reservar', 'anticipo', 'devolución'],
    audience: 'managers',
    body: `Tus clientas pueden pagar una señal o el servicio entero al reservar online. El dinero va directamente a la cuenta de Stripe de tu salón: KiraRoom no lo toca ni cobra comisión. Stripe cobra sus comisiones por cada pago.

## 1. Conecta tu cuenta de Stripe

1. Ve a Ajustes > [Cobros online](/dashboard/settings/cobros-online).
2. Pulsa **Conectar con Stripe**. Antes tienes que haber confirmado el correo de tu cuenta.
3. Stripe te pide tu identidad y tu cuenta bancaria; eso lo gestiona Stripe.
4. Al volver, el estado debe ser **Activa**. Si pone **Pendiente de completar** o **Requiere atención**, pulsa el botón para seguir en Stripe. **Comprobar el estado** lo vuelve a consultar.

## 2. Elige qué servicios lo piden

En [Servicios](/dashboard/services), en cada servicio:

- **Señal**: Sin señal, Importe fijo o Porcentaje del precio.
- **Permitir pagar el servicio completo por adelantado**: la clienta puede elegir pagarlo todo al reservar.

## Reglas de cobro

- **No pedir señal a clientas que ya han venido**: se reconoce a la clienta por su correo y su teléfono a la vez; si ya tiene una visita completada, reserva sin señal.
- La señal se devuelve si la clienta cancela con la **Antelación mínima para cancelar o cambiar online**, en [Ajustes](/dashboard/settings), pestaña Servicios.
- Con esa misma antelación puede cambiar de día la cita, una vez, desde el enlace de su email: la señal pasa a la nueva fecha.
- Si no se presenta, el salón se queda la señal, salvo que elijas devolverla al marcar **No se presentó**.
- Mientras paga, se le guarda el hueco 30 minutos.

El detalle de cada cobro está en [Pagos](/dashboard/payments).`,
  },

  // ───────────────────────── WhatsApp y avisos ─────────────────────────
  {
    slug: 'recordatorios-de-citas',
    category: 'whatsapp-avisos',
    title: 'Cómo funcionan los recordatorios de cita',
    summary: 'Cuándo y por qué canal salen los recordatorios, y cómo se cambian los avisos de una clienta.',
    pages: ['/dashboard/settings$', '/dashboard/settings/whatsapp'],
    keywords: ['aviso', 'confirmación', 'email', 'SMS', 'WhatsApp', '24 horas', 'notificaciones', 'avisos de sus citas'],
    body: `KiraRoom envía sola la confirmación y los recordatorios de cada cita pendiente o confirmada; no tienes que activar nada. La hora sale de la zona horaria de [Ajustes](/dashboard/settings), pestaña Preferencias.

## Cuándo y por dónde

- **24 horas antes**: por email y, si corresponde, por SMS y por WhatsApp.
- **1 hora antes**: por SMS o WhatsApp. Si la clienta no tiene ninguno de los dos, por email.
- **SMS**: solo en los planes Pro y Empresa.
- **WhatsApp**: sale desde el número del salón cuando lo tienes conectado, Meta ha aprobado la plantilla «Recordatorio de cita» y la clienta pidió los avisos por WhatsApp.

## Cómo pide una clienta los avisos por WhatsApp

- Al reservar online, marcando la casilla «Recibir los avisos de mi cita por WhatsApp». Solo aparece si el WhatsApp del salón está conectado.
- O pidiéndotelo a ti: abre su ficha en [Clientas](/dashboard/clients), ve a **Avisos de sus citas**, pulsa **Activar** junto a WhatsApp y confirma que te lo ha pedido. Queda anotado quién lo hizo.

## Quitar un canal a una clienta

Tus clientas no tienen cuenta en la web, así que los cambios los haces tú. En su ficha, en **Avisos de sus citas**, pulsa **Desactivar** junto a Email, SMS o WhatsApp. Afecta a la confirmación, los cambios y los recordatorios de sus citas.`,
  },
  {
    slug: 'conectar-whatsapp-business',
    category: 'whatsapp-avisos',
    title: 'Cómo conectar el WhatsApp Business del salón',
    summary: 'Conectar el número de WhatsApp Business con los datos de Meta y dejar aprobadas las plantillas de avisos.',
    pages: ['/dashboard/settings/whatsapp', '/dashboard/marketing/whatsapp'],
    keywords: ['Meta', 'token', 'plantillas', 'número', 'Administrador comercial', 'conectar WhatsApp', 'probar recepción', 'WABA'],
    audience: 'managers',
    body: `Con el WhatsApp Business del salón conectado, la recepcionista virtual atiende por WhatsApp y los avisos de cita salen desde tu número. Se conecta en [WhatsApp Business](/dashboard/settings/whatsapp); también llegas desde [Canales](/dashboard/settings/channels), en la tarjeta de WhatsApp.

## Conectar

Necesitas entrar en business.facebook.com con la cuenta que administra el WhatsApp del salón. La pantalla trae la guía «Cómo conseguir estos datos» (unos 10 minutos):

1. Crea un usuario del sistema (basta el rol Empleado) y asígnale, con control total, tu app de Meta, tu cuenta de WhatsApp y la cuenta de mensajes («Messaging account»). Si falta una, la conexión no funciona.
2. Genera un token que no caduque, con los permisos whatsapp_business_messaging y whatsapp_business_management.
3. Copia el ID del número en Meta y el ID de la cuenta de WhatsApp Business.
4. Pégalos en **Conexión manual** y pulsa **Conectar**. Se comprueban con Meta antes de guardarlos.
5. Si aparece **Falta registrar el número**, escribe un PIN de 6 cifras y pulsa **Registrar el número**. Si el número ya tenía un PIN de verificación en dos pasos, usa ese; si no, inventa uno y guárdalo. KiraRoom no lo guarda.
6. Pulsa **Probar recepción** y envía un WhatsApp a tu número desde otro móvil.

No uses el token temporal de «Configuración de la API»: caduca en 24 horas.

## Plantillas de mensaje

A quien no te ha escrito en las últimas 24 horas, WhatsApp solo le entrega mensajes con plantilla aprobada por Meta: recordatorios, confirmaciones, cambios y cancelaciones de cita, lista de espera y reseñas. Se envían a revisión al conectar y suelen aprobarse en unas horas. Si alguna sale **Sin enviar**, pulsa **Enviar a revisión**. Mientras no esté aprobada, ese aviso sale por email o SMS.

Si desconectas WhatsApp, las campañas pendientes no se envían y los avisos vuelven a salir por email o SMS.`,
  },
  {
    slug: 'avisos-por-sms',
    category: 'whatsapp-avisos',
    title: 'Cómo funcionan los avisos por SMS',
    summary: 'Qué planes envían SMS, a qué países y qué pasa cuando un SMS no se puede enviar.',
    pages: ['/dashboard/settings$'],
    keywords: ['mensaje de texto', 'recordatorio', 'extranjero', 'país', 'prefijo', 'móvil', 'no llega'],
    plans: ['pro', 'empresa'],
    body: `Los SMS de confirmación y de recordatorio de cita están en los planes Pro y Empresa. En el plan Esencial no se envían SMS, aunque en la ficha de la clienta aparezcan como activados.

## Cuándo se envían

- A clientas con teléfono en su ficha y con SMS activados en **Avisos de sus citas** (vienen activados).
- Recordatorios 24 horas y 1 hora antes de la cita.

## A qué números

Solo a teléfonos de España y del resto de la Unión Europea y el Espacio Económico Europeo (Noruega, Islandia y Liechtenstein). No se envían a Reino Unido, Suiza, Gibraltar, Andorra ni a otros países. Esas clientas reciben los avisos por email y, si lo pidieron, por WhatsApp.

## Límite en reservas online

Por seguridad, las reservas hechas desde tu página, el widget o la recepcionista virtual tienen un límite diario de SMS por salón y por número de teléfono. Si se supera, la cita se reserva igual, pero sus SMS no se envían; el email y el WhatsApp sí.

## Si no salen SMS

Si en la ficha de una clienta, en **Avisos de sus citas**, ves «El envío de SMS no está activado», ahora mismo no se pueden enviar SMS y los avisos salen por email o WhatsApp. Si ves «Sin teléfono en su ficha», añade su móvil en la ficha.`,
  },
  {
    slug: 'canales-instagram-messenger-telegram',
    category: 'whatsapp-avisos',
    title: 'Cómo conectar Instagram, Messenger y Telegram a la recepcionista',
    summary: 'Conectar la página de Facebook (con su Instagram) y un bot de Telegram para que la recepcionista virtual conteste.',
    pages: ['/dashboard/settings/channels', '/dashboard/conversaciones'],
    keywords: ['canales', 'Facebook', 'mensajes directos', 'DM', 'bot', 'BotFather', 'multicanal', 'redes sociales'],
    plans: ['pro', 'empresa'],
    audience: 'managers',
    body: `En Ajustes > [Canales](/dashboard/settings/channels) eliges dónde contesta la recepcionista virtual, con las mismas reglas que en tu web. El chat de tu web y WhatsApp están en todos los planes; Messenger, Instagram y Telegram, en Pro y Empresa. En Esencial, la pantalla te ofrece añadir el complemento Multicanal o subir de plan.

## Messenger e Instagram

1. Ten una página de Facebook del salón. Para Instagram, la cuenta debe ser profesional y estar vinculada a esa página (Instagram → Configuración → Cuenta → Cuentas vinculadas).
2. Pulsa **Conectar con Facebook**, elige la página del salón y autoriza a KiraRoom a leer y contestar sus mensajes.
3. Si la página tiene Instagram vinculado, verás también tu usuario de Instagram. Si no, solo se contestará en Messenger.

## Telegram

1. En Telegram, busca @BotFather y crea un bot: un nombre público y un usuario que termine en «bot».
2. Copia el token que te da BotFather y pégalo en **Bot Token**. KiraRoom lo comprueba y deja el bot listo.

## Después

Puedes apagar un canal sin desconectarlo. Si una tarjeta dice que el canal aún no está disponible, por ahora no se puede conectar. Lo que hablan tus clientas por cualquier canal está en [Conversaciones](/dashboard/conversaciones).`,
  },
  {
    slug: 'recordatorios-para-volver-a-reservar',
    category: 'whatsapp-avisos',
    title: 'Cómo recordar a tus clientas que les toca volver',
    summary: 'Los emails automáticos que invitan a una clienta a reservar cuando se acerca su próxima visita habitual.',
    pages: ['/dashboard/settings/rebooking'],
    keywords: ['rebooking', 'volver a reservar', 'reprogramación', 'cadencia', 'próxima visita', 'recordatorios proactivos', 'fidelizar'],
    audience: 'managers',
    body: `KiraRoom calcula cada cuánto viene cada clienta a cada servicio y, cuando se acerca su próxima visita, le envía un email invitándola a reservar. Se configura en Ajustes > [Recordatorios para volver a reservar](/dashboard/settings/rebooking).

1. Marca **Activar recordatorios proactivos**.
2. En **Días de antelación (1-7)**, elige cuántos días antes de la fecha prevista se envía.
3. En **Mínimo de visitas previas (1-10)**, elige cuántas visitas necesita una clienta para calcular su ritmo.
4. Pulsa **Guardar configuración**. Al cambiar los días o el mínimo de visitas se recalcula el próximo recordatorio de todas tus clientas.

Se envían por email, entre las 9:00 y las 21:00 de tu salón, con un enlace para darse de baja.

## A quién no se le envía

Son comunicaciones comerciales y siguen las reglas de las campañas: solo a clientas activas, nunca a quien dijo que no quiere promociones, se dio de baja o tiene un email que rebota. Tampoco a quien ya tiene una cita reservada, ni para un servicio que ya no se puede reservar.

## Seguimiento

Abajo ves los **Últimos recordatorios enviados**. En la ficha de cada clienta, en **Predicción de rebooking**, ves su próxima visita estimada y puedes pulsar **No recordar a este cliente**.`,
  },

  // ───────────────────────── Marketing y fidelización ─────────────────────────
  {
    slug: 'campanas-de-email',
    category: 'marketing',
    title: 'Cómo enviar una campaña de email a tus clientas',
    summary: 'Quién puede recibir una campaña de email, cómo crearla, enviarla o programarla, y las campañas de reactivación.',
    pages: ['/dashboard/email-campaigns'],
    keywords: ['newsletter', 'boletín', 'promoción', 'email marketing', 'destinatarias', 'reactivación', 'darse de baja', 'consentimiento'],
    plans: ['pro', 'empresa'],
    audience: 'managers',
    body: `En Marketing > [Campañas de email](/dashboard/email-campaigns) envías promociones y novedades. Salen con el nombre de tu salón y cada email lleva un enlace para darse de baja. Si tu plan no las incluye, la pantalla te lo indica.

## Quién la recibe

Solo clientas activas, con email, con **al menos una visita completada**, que no hayan dicho que no quieren promociones y que no se hayan dado de baja (ni tengan un email que rebota o marcó spam). Al elegirlas ves cuántas quedan fuera y por qué.

Una clienta que no ha dicho nada puede recibirlas hasta que diga que no. Si te dice que no quiere, abre su ficha en [Clientas](/dashboard/clients) y, en **Promociones**, pulsa **Anotar que no quiere** junto a «Por email».

## Crear y enviar

1. Pulsa **Nueva campaña**: nombre, tipo, asunto y contenido (admite HTML). En **Responder a** puedes poner otro email; vacío, las respuestas llegan al del salón.
2. En la tarjeta, pulsa **Añadir destinatarias** y elígelas (puedes filtrar), o usa **Enviar a todas las clientas**.
3. Pulsa **Enviar ahora** o **Programar campaña** (hora de tu salón).

Los emails salen poco a poco y el avance se ve en la tarjeta. Arriba ves cuántos te quedan este mes; si se acaban, la campaña queda en pausa y sigue sola el mes siguiente.

## Reactivación

**Reactivación** escribe sola cada día a las clientas que llevan los días que elijas sin volver, como mucho una vez al mes a cada una. Puedes incluir una promoción.`,
  },
  {
    slug: 'campanas-de-whatsapp',
    category: 'marketing',
    title: 'Cómo enviar promociones por WhatsApp',
    summary: 'Quién puede recibir promociones por WhatsApp, cómo anotar que una clienta acepta y cómo crear la campaña.',
    pages: ['/dashboard/marketing/whatsapp'],
    keywords: ['WhatsApp masivo', 'difusión', 'campaña', 'BAJA', 'consentimiento', 'Meta', 'mensaje masivo', 'promoción'],
    plans: ['pro', 'empresa'],
    audience: 'managers',
    body: `En Marketing > [WhatsApp masivo](/dashboard/marketing/whatsapp) envías promociones desde el WhatsApp de tu salón. Antes tienes que conectarlo en [WhatsApp Business](/dashboard/settings/whatsapp).

## Quién la recibe

WhatsApp solo permite promociones a quien ha aceptado recibirlas: si una clienta no ha dicho nada, no las recibe. Puede aceptar:

- Al reservar online, marcando la casilla opcional «Quiero recibir promociones de (nombre de tu salón) por WhatsApp». Solo aparece si el WhatsApp del salón está conectado.
- Diciéndotelo a ti: en su ficha de [Clientas](/dashboard/clients), en **Promociones**, pulsa **Anotar que acepta** junto a «Por WhatsApp» y confirma. Queda anotado con tu nombre.

Cada mensaje termina con «Responde BAJA si no quieres más promociones». Quien responde BAJA deja de recibirlas.

## Crear la campaña

1. Pulsa **Nueva campaña**.
2. Pon un nombre (solo lo ves tú) y escribe el mensaje. Con {{nombre}} se pone el nombre de cada clienta.
3. Elige a quién: todas las que lo han aceptado, o las que no vienen desde hace 30, 60, 90 días o 6 meses. Verás cuántas la recibirían.
4. Si quieres, elige fecha y hora.
5. Pulsa **Enviar a revisión de Meta**.

Meta revisa cada mensaje, normalmente en unas horas. Se envía cuando lo aprueba, entre las 9:00 y las 21:00 de tu salón y nunca en domingo. Si lo rechaza, verás el motivo para corregirlo.

Meta cobra los mensajes de promoción directamente a la cuenta de WhatsApp Business del salón, según su tarifa por país.`,
  },
  {
    slug: 'codigos-de-descuento',
    category: 'marketing',
    title: 'Cómo crear un código de descuento',
    summary: 'Crear promociones con código, limitarlas por fechas, usos o servicios, y aplicarlas al cobrar.',
    pages: ['/dashboard/promotions'],
    keywords: ['promociones', 'cupón', 'código promocional', 'oferta', 'porcentaje', 'rebaja'],
    plans: ['pro', 'empresa'],
    audience: 'managers',
    body: `En Marketing > [Promociones](/dashboard/promotions) creas códigos de descuento que tus clientas usan al pagar en caja.

1. Pulsa **Nueva promoción**.
2. Escribe el **Nombre de la promoción** y el **Código de descuento** (por ejemplo VERANO10).
3. Elige el **Tipo**: **Porcentaje** o **Importe fijo**, y su **Valor**.
4. Si quieres, pon **Fecha de inicio**, **Fecha de fin**, **Usos máx.**, **Máx. por clienta** y **Compra mín.**
5. En **Servicios**, deja **Todo el ticket** o elige servicios: entonces el descuento solo se aplica a esas líneas del ticket.
6. Pulsa **Crear**.

## Cómo se usa

Al cobrar en Caja y ventas > [TPV](/dashboard/pos), escribe el código en **Código promocional**. Los códigos no se pueden usar en la reserva online.

También puedes incluir una promoción en una campaña de reactivación de [Campañas de email](/dashboard/email-campaigns).

## Cambiar o quitar una promoción

El código no se puede cambiar después: es el que ya tienen tus clientas. Puedes **Desactivar** la promoción o eliminarla. Si ya se usó en caja, se archiva en vez de borrarse: se guardan sus usos y el código deja de valer.`,
  },
  {
    slug: 'programa-de-fidelizacion',
    category: 'marketing',
    title: 'Cómo crear un programa de puntos o tarjeta de sellos',
    summary: 'Configurar cómo se ganan los puntos, crear recompensas y canjearlas al cobrar.',
    pages: ['/dashboard/loyalty'],
    keywords: ['fidelización', 'recompensas', 'socios', 'canjear', 'niveles', 'tarjeta de fidelidad'],
    plans: ['pro', 'empresa'],
    audience: 'managers',
    body: `En Marketing > [Fidelización](/dashboard/loyalty) premias a tus clientas por volver. Los puntos se suman solos cuando una cita se completa y se cobra, o con cada venta en caja. Si se devuelve el pago o se cancela la cita, se restan.

## Crear el programa

1. En **Programa y recompensas**, ponle nombre y una descripción para tus clientes.
2. En **Cómo se ganan los puntos**, elige puntos por cada euro pagado, o puntos por visita pagada (tipo tarjeta de sellos).
3. Si quieres, pon **Puntos de bienvenida** y **Saldo mínimo para canjear**.
4. Deja marcado que se dé de alta a cada cliente en su primera visita pagada, o dalos de alta tú desde **Socios**.
5. Elige la **Caducidad de los puntos**: no caducan, o caducan tras un tiempo sin visitas. Cada visita o compra pagada renueva todos los puntos.
6. Pulsa **Crear programa**.

## Recompensas y canje

Con **Nueva recompensa** creas lo que se puede canjear: descuento en el ticket, servicio gratis, producto de regalo u otro regalo, con su coste en puntos. Se canjean al cobrar en [TPV](/dashboard/pos): si la clienta es socia, eliges la recompensa en el ticket.

## Más opciones

- **Niveles (opcional)**: quien acumula más puntos gana más por visita o por euro. Los niveles no bajan nunca.
- En **Socios** puedes ajustar los puntos de alguien para corregir un error; queda en su historial.`,
  },
  {
    slug: 'pedir-y-moderar-resenas',
    category: 'marketing',
    title: 'Cómo pedir reseñas y moderarlas',
    summary: 'Pedir opinión tras la cita, añadir el botón de Google y aprobar o rechazar las reseñas.',
    pages: ['/dashboard/reviews'],
    keywords: ['opiniones', 'valoraciones', 'Google', 'estrellas', 'Place ID', 'reseñas tras la cita', 'rechazar', 'ocultar'],
    audience: 'managers',
    body: `En Marketing > [Reseñas](/dashboard/reviews) ves las opiniones de tus clientas. Las aprobadas se muestran en tu página de reservas.

## Pedir opinión tras la cita

Con el complemento «Reseñas tras la cita», KiraRoom pide su opinión a la clienta después de cada cita completada: por WhatsApp a quien pidió los avisos de sus citas por WhatsApp (cuando Meta aprueba tu plantilla) y por email al resto. Se activa en **Configuración**, en **Pedir opinión tras la cita**. Nunca se pide a quien dijo que no, ni a quien tiene un email que rebotó o se dio de baja. Para WhatsApp, si la plantilla está sin enviar, pulsa **Enviar plantilla a Meta**.

## Botón de Google

Tras valorar, la clienta ve un botón para dejar también su reseña en Google. Para que aparezca, pega el Place ID de tu negocio o el enlace «Pedir reseñas» de tu perfil de Google y pulsa **Guardar**. Las reseñas de Google se responden desde tu perfil de Google.

## Moderar

Se publican todas las opiniones de clientas con una cita completada, positivas y negativas. Solo puedes rechazar u ocultar una por estos motivos: insultos o contenido ofensivo, datos personales, que no hable del servicio, o spam o duplicada. Queda registrado quién lo hizo y cuándo.

1. Filtra por **Por moderar**.
2. Pulsa **Aprobar**, o **Rechazar** y elige el motivo.

Si no revisas una opinión, se publica sola pasados unos días.`,
  },
];
