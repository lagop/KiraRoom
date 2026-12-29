import type { HelpArticle } from '../help-article';

/**
 * Primeros pasos, Agenda y citas, Plan/cuenta/seguridad. Written from the
 * panel as it is: the onboarding overlay and checklist
 * (app/dashboard/_components/onboarding), Más ajustes (/dashboard/onboarding),
 * the import screen, Citas (list, drawer, calendar), Ajustes > Generales,
 * Cierres y festivos, Calendarios, Plan y suscripción and Seguridad.
 */
export const GROUP_A_ARTICLES: HelpArticle[] = [
  // ─── Primeros pasos ────────────────────────────────────────────────
  {
    slug: 'configurar-tu-salon-al-empezar',
    category: 'primeros-pasos',
    title: 'Cómo configurar tu salón al empezar',
    summary: 'Los tres pasos que te pide KiraRoom la primera vez que entras: datos del salón, primer servicio y horarios.',
    pages: ['/dashboard/onboarding', '/dashboard/settings/salon'],
    keywords: ['alta', 'empezar', 'asistente', 'configuración inicial', 'primer servicio', 'primer profesional', 'horario de apertura', 'logo'],
    audience: 'managers',
    body: `La primera vez que entras al panel, KiraRoom te guía con la pantalla «Vamos a configurar tu salón en 3 pasos». Cada paso se guarda con su botón y pasa solo al siguiente.

1. **Identidad del negocio.** Nombre del salón, teléfono, dirección, ciudad, código postal y email de contacto del salón. Si quieres, sube también el logo. Pulsa **Guardar y continuar**.
2. **Crea tu primer servicio.** Marca los servicios sugeridos que haces o escribe uno tuyo con su duración y su precio. Pulsa **Guardar y continuar**. Después puedes cambiar precios y duraciones en [Servicios](/dashboard/services).
3. **Define los horarios.** Crea tu primer profesional (nombre y apellidos; el email es opcional), marca los días y las horas que trabaja, los servicios que hace y el horario de apertura del salón. Pulsa **Guardar y terminar**.

Si tienes que dejarlo a medias, pulsa **Cerrar sesión** al pie de la pantalla: lo que ya hayas guardado se queda y la próxima vez sigues por el mismo paso.

Al terminar aparece la lista **Optimiza tu salón** con el resto de recomendaciones: [mira cómo usarla](/dashboard/ayuda/lista-optimiza-tu-salon).

Estos pasos solo los ven la dirección del salón y los encargados. Los profesionales entran directamente al panel.`,
  },
  {
    slug: 'lista-optimiza-tu-salon',
    category: 'primeros-pasos',
    title: 'Cómo completar las recomendaciones de «Optimiza tu salón»',
    summary: 'Qué es la lista de recomendaciones de la esquina del panel, cómo se marcan sus pasos y cómo recuperarla si la cierras.',
    pages: ['/dashboard', '/dashboard/onboarding'],
    keywords: ['checklist', 'recomendaciones', 'pasos pendientes', 'más ajustes', 'cita de prueba', 'omitir', 'recuperar lista'],
    audience: 'managers',
    body: `Después de la configuración inicial, abajo a la derecha aparece **Optimiza tu salón**: recomendaciones para sacarle más partido a KiraRoom. En el inicio del panel se muestra abierta; en las demás pantallas, como un botón con el número de pasos pendientes.

Las recomendaciones son:
- Publica tu widget o QR
- Importa tus clientas
- Recibe tu primera reserva
- Activa recordatorios automáticos
- Conecta WhatsApp Business
- Datos legales (razón social, NIF y email)
- Imagen de portada y descripción

Cada una tiene un enlace a la pantalla donde se hace. No hace falta marcarlas: se tachan solas cuando KiraRoom ve que ya está hecho. Si alguna no te interesa, pulsa **Omitir**.

Con la flecha de abajo la pliegas y con la **X** la cierras. Para volver a verla, pulsa **Ver recomendaciones pendientes** en la cabecera del [Panel](/dashboard).

## Más ajustes y cita de prueba
Al pie de la lista, **Más ajustes** te lleva a [una pantalla](/dashboard/onboarding) con enlaces a todo lo demás y a la **Cita de prueba**: crea una cita para ver cómo funciona la agenda. Sale con la etiqueta «Prueba», no avisa a nadie, no cuenta en las cifras y se borra sola al día siguiente, salvo que la cobres o la factures. Necesitas al menos un profesional y un servicio activos.`,
  },
  {
    slug: 'importar-servicios-y-citas',
    category: 'primeros-pasos',
    title: 'Cómo traer tus servicios y tus citas de otro programa',
    summary: 'Importar desde un CSV o un Excel tus servicios y las citas pendientes de tu programa anterior, revisando antes lo que se va a guardar.',
    pages: ['/dashboard/clients/import', '/dashboard/services'],
    keywords: ['importar', 'migrar', 'CSV', 'Excel', 'Booksy', 'Treatwell', 'Fresha', 'plantilla', 'cambiar de programa', 'agenda pendiente'],
    audience: 'managers',
    body: `Si vienes de otro programa, puedes traer a KiraRoom tus servicios y tu agenda pendiente sin apuntarlos a mano. Pulsa **Importar** en [Servicios](/dashboard/services) o en [Citas](/dashboard/appointments), o entra en [Importar](/dashboard/clients/import) y elige arriba **Servicios** o **Citas**.

1. **Prepara el archivo.** Exporta tus datos a CSV o Excel (.xlsx; se lee la primera hoja). La pantalla te dice qué columnas reconoce. Si empiezas de cero, pulsa **Descargar plantilla**. Luego pulsa **Siguiente**.
2. **Sube el archivo** y pulsa **Previsualizar**. Todavía no se guarda nada.
3. **Revisa antes de importar.** Verás cuántas filas entran, cuáles ya existen y cuáles tienen errores. Pulsa **Importar** para guardar.

## Servicios
Se leen el nombre del servicio, la duración («45 min», «1 h», «1:30») y el precio; la categoría y la descripción son opcionales. Si ya tienes un servicio con el mismo nombre, se actualizan su duración y su precio.

## Citas
- Importa antes los servicios: cada cita se une a tus servicios y profesionales por el nombre.
- Solo entran las citas que aún no han pasado; las canceladas se omiten.
- La clienta se busca por teléfono, email o nombre, y si no existe se crea.
- No se envía ninguna confirmación. Si tu programa anterior todavía manda recordatorios, desmarca **Enviar los recordatorios de estas citas desde KiraRoom** para que no reciban dos.

Para las clientas, mira [cómo importar tus clientas](/dashboard/ayuda/importar-clientas).`,
  },
  {
    slug: 'lista-para-la-primera-reserva-online',
    category: 'primeros-pasos',
    title: 'Cómo dejar el salón listo para la primera reserva online',
    summary: 'Lo que conviene revisar para que tus clientas puedan reservar desde tu página, y dónde está el enlace para compartirla.',
    pages: ['/dashboard', '/dashboard/compartir'],
    keywords: ['página de reservas', 'reservar online', 'enlace', 'QR', 'huecos', 'primera cita', 'confirmar reservas', 'no salen horas'],
    audience: 'managers',
    body: `Tus clientas reservan desde tu página de reservas. Antes de compartirla, revisa estos puntos:

1. **Servicios reservables.** En [Servicios](/dashboard/services), abre cada servicio y deja activado **Reservable online**, en el apartado «Reserva online». Los que no lo tengan solo se pueden reservar desde el panel.
2. **Quién hace cada servicio.** En [Profesionales](/dashboard/professionals), cada profesional tiene que tener marcados los servicios que hace.
3. **Horarios.** Solo se ofrecen huecos dentro del horario de cada profesional (si lo tiene) y del horario del salón (si lo has puesto). Mira [cómo poner los horarios](/dashboard/ayuda/horario-del-salon-y-de-cada-profesional). Los días de [Cierres y festivos](/dashboard/settings/cierres) salen cerrados.
4. **Confirmación.** En [Ajustes > Generales](/dashboard/settings), pestaña Servicios, decide si quieres **Confirmar automáticamente las reservas online**. Si está desactivado, las reservas entran como pendientes hasta que las confirmes.

## Comparte tu página
En [Comparte tu página](/dashboard/compartir) tienes el enlace (**Copiar**, **Abrir** o **Enviar por WhatsApp**), el código QR, una imagen para redes, material para imprimir y el widget para tu web. Pulsa **Abrir** para ver la página como la verán tus clientas. Más detalles en [cómo compartir tu página de reservas](/dashboard/ayuda/compartir-pagina-de-reservas).

Si quieres un email cada vez que alguien reserve online, actívalo en [Seguridad](/dashboard/settings/seguridad), apartado **Tus avisos por email**.`,
  },

  // ─── Agenda y citas ────────────────────────────────────────────────
  {
    slug: 'crear-una-cita',
    category: 'agenda',
    title: 'Cómo crear una cita desde el panel',
    summary: 'Apuntar una cita a mano eligiendo clienta, servicios y una hora libre, desde el listado o desde el calendario.',
    pages: ['/dashboard/appointments', '/dashboard'],
    keywords: ['nueva cita', 'dar cita', 'apuntar', 'agendar', 'reservar por teléfono', 'hueco libre', 'calendario', 'varios servicios'],
    body: `1. Ve a [Citas](/dashboard/appointments) y pulsa **Nueva cita**.
2. **Clienta:** escribe su nombre y elígela de la lista. Si es nueva, créala antes en [Clientas](/dashboard/clients) con **Añadir clienta**.
3. **Servicios:** elige el servicio y el profesional, o **Cualquiera que esté libre**. Puedes añadir más servicios a la misma visita y marcar si uno se hace **A la vez que el anterior**.
4. **Preferencias de fecha y hora:** elige, por ejemplo, **Próximo hueco disponible**, **Hoy por la mañana** o **Fecha y hora específicas**. KiraRoom te enseña las horas libres: elige una.
5. Añade notas si quieres y pulsa **Crear cita**.

## Desde el calendario
Cambia a la vista **Calendario**, busca el día y pulsa en un hueco libre de la columna del profesional. Se abre una ficha corta para elegir clienta y servicio; pulsa **Crear cita**.

## Fuera de horario
Si la hora cae fuera del horario, la dirección del salón o un encargado pueden crearla igualmente con **Crear igualmente** (por ejemplo, para una clienta que entra sin cita). Lo que nunca se permite es que se pise con otra cita del mismo profesional.

## Profesionales
Un profesional crea citas para sí mismo. Si quieres que también pueda darlas a sus compañeros, activa **Permitir que profesionales creen citas para otros** en [Ajustes > Generales](/dashboard/settings), pestaña Usuarios.`,
  },
  {
    slug: 'mover-una-cita',
    category: 'agenda',
    title: 'Cómo mover una cita a otra hora, día o profesional',
    summary: 'Cambiar la hora o el profesional arrastrando en el calendario, o el día y la hora desde la ficha de la cita.',
    pages: ['/dashboard/appointments'],
    keywords: ['cambiar hora', 'reprogramar', 'arrastrar', 'cambiar de día', 'otro profesional', 'editar cita', 'aplazar', 'reagendar'],
    body: `## Arrastrando en el calendario
1. En [Citas](/dashboard/appointments), cambia a la vista **Calendario** y busca el día.
2. Arrastra la cita hacia arriba o hacia abajo para cambiar la hora (de 15 en 15 minutos), o a la columna de otro profesional. En una tablet, mantén pulsada la cita antes de arrastrarla.
3. Verás el aviso «Cita movida» con la nueva hora.

Si la visita tiene varios servicios, la dirección del salón o un encargado eligen si mueven la visita entera o solo ese servicio. Un profesional solo puede mover sus citas dentro de su propia columna.

## Cambiar el día
1. En el **Listado** de [Citas](/dashboard/appointments), pulsa el icono del ojo (**Ver detalles**) de la cita.
2. Pulsa **Editar**, cambia la fecha o la hora en «Fecha y hora» y pulsa **Guardar**.

## Lo que no se permite
KiraRoom no deja mover una cita encima de otra del mismo profesional, fuera de su horario o del horario del salón, a un cierre o una ausencia, ni al pasado. Si pasa, verás «No se ha movido» con el motivo.

Al cambiar el día o la hora de una cita, KiraRoom avisa a la clienta del cambio. Si arrastras una visita de varios servicios (entera o un solo servicio), no se envía aviso: díselo tú.`,
  },
  {
    slug: 'cancelar-cita-o-marcar-no-presentada',
    category: 'agenda',
    title: 'Cómo cancelar una cita o marcar que no se presentó',
    summary: 'Los cambios de estado de una cita: confirmar, empezar, completar, cancelar y «No se presentó».',
    pages: ['/dashboard/appointments', '/dashboard/appointments/*'],
    keywords: ['anular', 'no show', 'falta', 'no vino', 'completar', 'confirmar', 'estado de la cita', 'devolver pago'],
    body: `Los botones de estado están en cada fila del listado de [Citas](/dashboard/appointments) y arriba en la ficha de la cita. Solo aparecen los que sirven para el estado en que está.

- **Confirmar:** pasa una cita pendiente a confirmada.
- **Inicio:** marca que la cita ha empezado (queda «En curso»).
- **Completar:** la cierra. Una cita completada ya no puede cambiar de estado y, si el salón emite facturas automáticas, se genera la factura.
- **No se presentó:** solo aparece cuando ya ha llegado la hora de la cita. Solo lo ve tu equipo: a la clienta no se le envía nada. Si había pagado online, eliges si se lo queda el salón (viene marcado) o se le devuelve. Si al final llega tarde, pulsa **Confirmar** para recuperarla.
- **Cancelar:** puedes escribir un motivo (opcional). Se avisa a la clienta y, si la cita es más adelante, el hueco se ofrece a la lista de espera.

## Si la clienta quiere cambiarla ella
Quien reservó online puede cambiar el día o la hora desde el enlace de su email, una sola vez y con la misma antelación que para cancelar. Elige entre las horas que tu salón ofrece online; el servicio y lo que pagó se mantienen. Te llega un aviso y el hueco que deja se ofrece a la lista de espera. Para otro cambio, o si en la visita participan varias profesionales, tiene que llamarte.

## Si la clienta pagó online
Al cancelar, lo que pagó online se le devuelve automáticamente. Si es una cancelación tardía y quieres quedártelo, marca **No devolver el pago (cancelación tardía)** antes de confirmar.

## Cancelar no es borrar
Una cita cancelada queda en el historial de la clienta. Si una cita se apuntó por error, la dirección del salón o un encargado pueden eliminarla desde su página completa (**Eliminar**); entonces desaparece de la agenda sin dejar rastro en el historial.`,
  },
  {
    slug: 'horario-del-salon-y-de-cada-profesional',
    category: 'agenda',
    title: 'Cómo poner el horario del salón y el de cada profesional',
    summary: 'Días y horas de apertura del salón y horario semanal de cada profesional, con jornada partida.',
    pages: ['/dashboard/settings$', '/dashboard/professionals'],
    keywords: ['horario de apertura', 'turnos', 'jornada partida', 'cerrar a mediodía', 'días libres', 'tramos', 'horario semanal', 'apertura'],
    audience: 'managers',
    body: `Para reservar online solo se ofrecen huecos cuando abre el salón y trabaja el profesional.

## Horario del salón
1. Ve a [Ajustes > Generales](/dashboard/settings), pestaña General, apartado **Horario del salón**.
2. Elige **Horario propio del salón** y marca los días que abre. Los días sin marcar, el salón está cerrado.
3. Si cierras a mediodía, pulsa **Añadir tramo** para poner un segundo tramo (por ejemplo, 10:00–14:00 y 17:00–20:00). Puedes poner hasta tres tramos por día.
4. Pulsa **Guardar cambios**.

Con **Sin horario del salón** cuenta solo el horario de cada profesional. Las reservas online, la recepcionista virtual y tu página respetan el horario del salón; desde el panel, la dirección del salón o un encargado pueden dar una cita fuera de él confirmándolo.

## Horario de cada profesional
El del primer profesional se pone al configurar el salón. Para cambiarlo:
1. En [Profesionales](/dashboard/professionals), pulsa **Horario y ausencias** en su tarjeta.
2. Baja hasta **Horario semanal**. Si no tiene, pulsa **Definir horario**.
3. Marca los días que trabaja (los demás quedan como «Libre») y sus tramos, con **Añadir tramo** si para a comer.
4. Pulsa **Guardar cambios**.

Un profesional sin horario se puede reservar a cualquier hora en que abre el salón. En esa misma pantalla puedes apuntar sus ausencias. Para cerrar todo el salón, usa [Cierres y festivos](/dashboard/settings/cierres).`,
  },
  {
    slug: 'cierres-y-festivos',
    category: 'agenda',
    title: 'Cómo cerrar el salón un festivo o por vacaciones',
    summary: 'Marcar los días u horas en que el salón no abre para que nadie pueda reservar en ese tiempo.',
    pages: ['/dashboard/settings/cierres'],
    keywords: ['festivo', 'vacaciones', 'cierre', 'Navidad', 'fiesta local', 'reforma', 'bloquear agenda', 'días cerrados'],
    audience: 'managers',
    body: `1. Ve a [Cierres y festivos](/dashboard/settings/cierres), dentro de Ajustes.
2. En **Añadir un cierre**, elige **Desde** y **Hasta (incluido)**. Para un solo día, pon la misma fecha en las dos.
3. Si solo cierras unas horas, desmarca **Todo el día** y pon la hora de inicio y la de fin: se aplican esas horas cada día del periodo.
4. Escribe un motivo si quieres (Navidad, fiesta local, reforma…). Se ve en la agenda; tus clientas no lo ven.
5. Pulsa **Añadir cierre**.

Mientras dure el cierre no se ofrecen citas online ni por la recepcionista virtual, y tu página de reservas muestra esos días como cerrados.

## Si ya hay citas ese día
Antes de guardar, KiraRoom te enseña las citas que coinciden. No se cancelan solas: pulsa **Guardar igualmente** y después muévelas o avisa a tus clientas, o vuelve atrás. Esas citas aparecen también en [Solicitudes de ausencia](/dashboard/solicitudes-ausencia), donde puedes pasarlas a otra profesional libre o cancelarlas avisando a la clienta.

## Cambiar o quitar un cierre
Usa **Editar** o el botón de eliminar junto al cierre en la lista. Al eliminarlo se vuelven a ofrecer citas en ese tiempo.

Para el día libre o las vacaciones de una sola persona del equipo, mira [vacaciones y ausencias del equipo](/dashboard/ayuda/vacaciones-y-ausencias-del-equipo).`,
  },
  {
    slug: 'ver-citas-en-google-apple-outlook',
    category: 'agenda',
    title: 'Cómo ver las citas en Google Calendar, Apple o Outlook',
    summary: 'Suscribirte a la agenda del salón o de cada profesional desde tu app de calendario con un enlace privado.',
    pages: ['/dashboard/settings/calendar-feeds'],
    keywords: ['ics', 'sincronizar', 'calendario del móvil', 'suscribirse', 'iPhone', 'enlace privado', 'agenda personal', 'Calendarios'],
    audience: 'managers',
    body: `En [Calendarios](/dashboard/settings/calendar-feeds), dentro de Ajustes, tienes enlaces privados para suscribirte a la agenda desde Google Calendar, Apple Calendar u Outlook:
- **Salón completo:** todas las citas del salón en un solo calendario.
- **Por profesional:** un enlace por profesional, con solo sus citas.

1. Pulsa **Copiar** junto al enlace que quieras.
2. En tu app de calendario, añade un calendario nuevo desde una URL (suscripción) y pega el enlace.

Es una suscripción de solo lectura: las citas se crean y se cambian en KiraRoom y tu calendario las va recogiendo. Incluye desde 30 días atrás hasta 180 días por delante, sin las canceladas; las citas pendientes de confirmar salen marcadas como provisionales. Cada cita muestra solo el servicio y el nombre de pila de la clienta: ni apellidos, ni teléfono, ni email, ni notas.

Los profesionales no entran en Ajustes: pásale a cada uno su enlace. Si le quitas el acceso al panel, su enlace deja de funcionar.

## Si un enlace se ha filtrado
Quien tenga un enlace puede ver esas citas, así que no los compartas. Si uno ha llegado a quien no debía, pulsa **Regenerar enlaces**: los anteriores dejan de funcionar y tendrás que volver a suscribir todos los calendarios, el del salón y los de cada profesional.`,
  },

  // ─── Plan, cuenta y seguridad ──────────────────────────────────────
  {
    slug: 'que-incluye-cada-plan',
    category: 'cuenta',
    title: 'Qué incluye cada plan de KiraRoom',
    summary: 'Esencial, Pro y Empresa: precio y qué tiene cada uno, y cómo funciona la prueba de 14 días.',
    pages: ['/dashboard/billing$', '/dashboard/multi-location'],
    keywords: ['precio', 'tarifa', 'Esencial', 'Pro', 'Empresa', 'prueba gratis', 'cuánto cuesta', 'límite de profesionales'],
    body: `Los tres planes tienen clientas y citas ilimitadas. Los precios son finales, sin impuestos añadidos.

## Esencial: 49 € al mes
- Hasta 4 profesionales
- Agenda y página de reservas online
- Recordatorios automáticos por email y WhatsApp
- Facturas con IVA o IGIC
- Recepcionista IA en tu web y en WhatsApp: 500 mensajes al mes

## Pro: 79 € al mes
Todo lo de Esencial y además:
- Hasta 10 profesionales
- Campañas de email y de WhatsApp
- Fidelización, promociones y tarjetas regalo
- Comisiones y analítica avanzada
- Recepcionista IA también en Messenger, Instagram y Telegram: 2.000 mensajes al mes
- Copiloto para consultar los datos del salón

## Empresa: 149 € al mes por local
Todo lo de Pro y además:
- Profesionales ilimitados
- Varios locales con informe consolidado, en [Multi-local](/dashboard/multi-location)
- Recepcionista IA: 3.000 mensajes al mes por local
- Copiloto que, además de consultar, también hace gestiones

## Prueba gratis
Al darte de alta tienes 14 días con todo lo del plan Pro, sin tarjeta y con 500 mensajes de la recepcionista IA. Si al terminar no has elegido plan, tienes 3 días de margen en los que todo sigue funcionando igual y tu página sigue aceptando reservas. Pasado el margen, el salón pasa a modo solo lectura: durante 30 días puedes consultar y exportar tus datos, pero no crear citas ni recibir reservas. Las que ya tenías dadas siguen en pie: salen sus recordatorios y puedes cancelarlas.

El plan se contrata en [Plan y suscripción](/dashboard/billing), solo desde la cuenta de la dirección del salón. Mira [cómo contratar o cambiar de plan](/dashboard/ayuda/contratar-o-cambiar-de-plan).`,
  },
  {
    slug: 'contratar-o-cambiar-de-plan',
    category: 'cuenta',
    title: 'Cómo contratar o cambiar de plan y cambiar la tarjeta',
    summary: 'Elegir plan, subir o bajar de plan, cambiar la tarjeta y descargar los recibos de tu suscripción a KiraRoom.',
    pages: ['/dashboard/billing$'],
    keywords: ['suscripción', 'pagar', 'subir de plan', 'bajar de plan', 'método de pago', 'tarjeta', 'recibos', 'Stripe', 'facturas de KiraRoom'],
    audience: 'owner',
    body: `Todo lo de tu suscripción está en [Plan y suscripción](/dashboard/billing), dentro de Ajustes. Solo lo ve la cuenta de la dirección del salón, que es quien paga.

## Contratar un plan
1. En **Cambiar de plan**, pulsa **Elegir plan** (o **Contratar este plan**) en el que quieras y confirma.
2. Irás a la página de pago segura de Stripe para poner la tarjeta.
3. Al volver, tu plan aparece activo en unos segundos.

Si contratas durante la prueba no la pierdes: sigues con Pro hasta que termine y el primer cobro llega ese día. Si contratas en sus dos últimos días, se cobra al momento, pero mantienes Pro hasta el final de la prueba. Si la prueba ya ha terminado y estás en los 3 días de margen, se cobra al momento y tu plan empieza ese mismo día.

## Cambiar de plan
Si ya pagas, pulsa **Cambiar a este plan** y confirma. Stripe ajusta el próximo cobro según los días que quedan del periodo. Si bajas de plan, dejas de tener lo que el nuevo no incluye; si tu salón tiene más de lo que permite (por ejemplo, más profesionales), te dirá qué desactivar antes.

En el plan Empresa, en **Locales contratados** eliges cuántos locales pagas.

## Tarjeta, datos de facturación y recibos
En **Métodos de pago y datos de facturación**, pulsa **Gestionar en Stripe** para cambiar la tarjeta, la dirección de facturación o el email del recibo, y para descargar los PDF. Tus facturas de KiraRoom también salen en la lista **Facturas** de esa misma pantalla.`,
  },
  {
    slug: 'cancelar-la-suscripcion',
    category: 'cuenta',
    title: 'Cómo cancelar la suscripción',
    summary: 'Qué pasa al cancelar, hasta cuándo mantienes todo y cómo anular la cancelación o reactivar el plan.',
    pages: ['/dashboard/billing$'],
    keywords: ['darse de baja', 'dar de baja', 'anular', 'modo lectura', 'reactivar', 'exportar datos', 'dejar KiraRoom'],
    audience: 'owner',
    body: `1. Ve a [Plan y suscripción](/dashboard/billing), dentro de Ajustes.
2. Junto a tu plan actual, pulsa **Cancelar suscripción** y confirma.

Si pagas una suscripción, mantienes todo hasta el final del periodo que ya has pagado; la pantalla te dice la fecha («Se cancelará el…»). Hasta ese día puedes pulsar **Anular cancelación** y la suscripción se renovará con normalidad.

Cuando termina, el salón pasa a **modo solo lectura** durante 30 días: puedes consultar y exportar tus datos, pero no crear ni cambiar citas, clientas ni servicios, y tu página no acepta reservas. Las citas que ya tenías dadas siguen en pie: tus clientas reciben su recordatorio y puedes cancelarlas desde la agenda. 30 días después de ese plazo (60 en total), los datos se anonimizan.

Si cancelas durante la prueba sin haber contratado un plan, el modo solo lectura empieza en ese momento.

## Volver a activarla
En modo solo lectura, pulsa **Reactivar plan** en la misma pantalla. Irás a la página de pago de Stripe y tu plan se reactiva en cuanto se confirma el pago.

Solo la dirección del salón puede cancelar o reactivar la suscripción; el resto del equipo ve un aviso para pedírselo.`,
  },
  {
    slug: 'verificacion-en-dos-pasos',
    category: 'cuenta',
    title: 'Cómo activar la verificación en dos pasos',
    summary: 'Proteger tu cuenta con un código del móvil al entrar, guardar los códigos de recuperación y cambiar la contraseña.',
    pages: ['/dashboard/settings/seguridad'],
    keywords: ['seguridad', '2FA', 'código', 'app de autenticación', 'Google Authenticator', 'códigos de recuperación', 'contraseña', 'móvil perdido'],
    body: `Con la verificación en dos pasos, al entrar se te pide la contraseña y un código de tu móvil: aunque alguien conozca tu contraseña, no podrá entrar. Cada persona del equipo la activa en su propia cuenta.

1. Ve a [Seguridad](/dashboard/settings/seguridad) y, en **Verificación en dos pasos**, pulsa **Activar**, escribe tu contraseña y pulsa **Continuar**.
2. Abre una app de autenticación en el móvil (Google Authenticator, Microsoft Authenticator, Authy…) y escanea el código QR. Si no puedes, escribe en la app la clave que aparece debajo.
3. Escribe el código de 6 cifras que te da la app y pulsa **Confirmar**.
4. Guarda los **códigos de recuperación** con **Copiar** o **Descargar** en un sitio seguro y pulsa **Ya los he guardado**. No se vuelven a mostrar.

Al activarla se cierra la sesión en tus otros dispositivos; en el que estás sigues dentro.

## Si pierdes el móvil
Cada código de recuperación te deja entrar una vez. Una vez dentro, pulsa **Nuevos códigos de recuperación** si te quedan pocos (los anteriores dejan de servir). Para pasarla a un móvil nuevo, pulsa **Desactivar**, escribe tu contraseña y un código de recuperación, y vuelve a activarla.

## Cambiar la contraseña
En la misma pantalla, en **Cambiar contraseña**, escribe la actual y la nueva dos veces.`,
  },
  {
    slug: 'reportar-un-problema-y-acceso-de-soporte',
    category: 'cuenta',
    title: 'Cómo avisar de un problema o pedir ayuda a soporte',
    summary: 'Enviar un reporte desde el panel y decidir si el equipo de soporte de KiraRoom puede entrar en tu panel para ayudarte.',
    pages: ['/dashboard/settings/seguridad', '/dashboard/ayuda'],
    keywords: ['bug', 'error', 'fallo', 'incidencia', 'no funciona', 'soporte técnico', 'acceso de soporte', 'contactar', 'asistente', 'ayuda'],
    body: `## Reportar un problema
1. Abajo del menú lateral, pulsa **Reportar bug**.
2. Escribe un **Asunto** y, en **Descripción**, qué estabas haciendo, qué esperabas y qué ha pasado.
3. Pulsa **Enviar reporte**.

KiraRoom adjunta automáticamente la dirección de la pantalla en la que estabas y la versión de la app. Recibirás un acuse en el email de tu cuenta con un **identificador de seguimiento**: menciónalo si vuelves a escribirnos.

## Preguntar al asistente de ayuda
En [Ayuda](/dashboard/ayuda), abajo del menú lateral, puedes buscar cualquier duda o preguntarla al asistente, que responde con estos artículos a cualquier hora. Si no lo resuelve, o es algo de cobros, facturas o un error, te prepara un caso para el equipo de KiraRoom: lo revisas y lo envías tú con el botón **Enviar al equipo de KiraRoom**, junto con la conversación.

## Dejar que soporte entre en tu panel
Si nos pides ayuda, el equipo de soporte puede entrar en tu panel para verlo como tú. Lo decide la dirección del salón en [Seguridad](/dashboard/settings/seguridad), apartado **Soporte de KiraRoom**, con la casilla **Permitir que soporte de KiraRoom entre en mi panel**.

- Soporte puede revisarlo todo y configurar la agenda, los servicios, el equipo y la web. Nunca puede pagar ni cambiar tu plan, tocar tus datos fiscales, contraseñas o accesos, ni exportar tus clientas.
- Cada vez que entra te enviamos un email, y la sesión se cierra sola como máximo a las 2 horas.
- En **Últimas sesiones de soporte** ves cuándo entró, el motivo y cuánto duró.

Si quitas la casilla y había una sesión de soporte abierta, se cierra en ese momento.`,
  },
];
