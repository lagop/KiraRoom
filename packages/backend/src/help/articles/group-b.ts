import type { HelpArticle } from '../help-article';

/**
 * Help articles: Clientas, Equipo y servicios, Informes y comisiones.
 * Written from what the panel does (packages/frontend/app/dashboard/**)
 * and the backend rules behind it.
 */
export const GROUP_B_ARTICLES: HelpArticle[] = [
  // ---- Clientas -------------------------------------------------------------
  {
    slug: 'anadir-clienta-y-ver-su-ficha',
    category: 'clientas',
    title: 'Cómo añadir una clienta y consultar su ficha',
    summary: 'Dar de alta a una clienta, qué muestra su ficha y cómo bloquearla para que no reserve online.',
    pages: ['/dashboard/clients/*', '/dashboard/clients'],
    keywords: ['datos de la clienta', 'nueva clienta', 'historial', 'bloquear', 'bloqueada', 'notas', 'NIF', 'eliminar clienta'],
    body: `Todas tus clientas están en [Clientas](/dashboard/clients). Puedes buscarlas por nombre, email o teléfono y filtrarlas por estado.

## Añadir una clienta
1. Pulsa **Añadir clienta**.
2. Escribe nombre y apellidos (obligatorios) y, si los tienes, email, teléfono, NIF, fecha de nacimiento y notas.
3. Si te dice que no quiere promociones, marca «No quiere recibir promociones ni novedades del salón por email».
4. Pulsa **Añadir clienta**.

Dos clientas del salón no pueden tener el mismo email.

## Su ficha
Pulsa su nombre para abrirla. Verás sus datos, el **Historial de citas** con lo cobrado en cada una y apartados como **Promociones**, **Avisos de sus citas** y **Predicción de rebooking**. Para cambiar sus datos, pulsa el lápiz en la lista.

## Bloquear o eliminar
La dirección del salón puede poner su **Estado** en **Bloqueada** al editarla. Una clienta bloqueada no puede reservar desde tu página, el widget ni la recepcionista (el equipo sí puede darle cita desde el panel) y no recibe campañas de email.

Al eliminarla, si no tiene citas ni pagos se borra; si tiene historial, queda inactiva y se conserva.

## Si eres profesional
Ves solo a las clientas con alguna cita contigo. De sus visitas con otras compañeras ves fecha y servicios, sin importes ni notas, y no puedes cambiar su email ni su estado.`,
  },
  {
    slug: 'importar-clientas',
    category: 'clientas',
    title: 'Cómo importar tus clientas desde otro programa o un Excel',
    summary: 'Subir un CSV o un Excel con tus clientas, revisar la vista previa y evitar duplicados.',
    pages: ['/dashboard/clients/import', '/dashboard/clients$'],
    keywords: ['CSV', 'xlsx', 'Booksy', 'Treatwell', 'Fresha', 'plantilla', 'migrar', 'cambiar de programa'],
    audience: 'managers',
    body: `Si vienes de otro programa (Booksy, Treatwell, Fresha…), exporta tus clientas a CSV o Excel y súbelas tal cual. Solo la dirección del salón puede importar.

1. En [Clientas](/dashboard/clients), pulsa **Importar** y deja elegida la pestaña **Clientes**.
2. En «1. Prepara el archivo», si empiezas de cero pulsa **Descargar plantilla** y rellénala. Luego pulsa **Siguiente →**.
3. Sube el archivo CSV o Excel (.xlsx); del Excel se lee la primera hoja. Pulsa **Previsualizar**.
4. Revisa el resumen: nuevas, las que ya existen o están repetidas y las filas con errores. Con **Descargar filas con errores (CSV)** te llevas las que fallan para corregirlas.
5. Pulsa **Importar** para terminar.

Si tu archivo es .xls, .ods o de Numbers, guárdalo antes como .xlsx o CSV.

## Qué columnas se leen
Nombre (o Cliente / Nombre completo), Apellidos, Teléfono o Móvil, Email, Fecha de nacimiento y Notas. Cada fila necesita un teléfono o un email.

## Duplicados
No se duplican las clientas que ya tienes: se reconoce a la misma persona por el email, o por el teléfono y el nombre. Si dos personas comparten teléfono con nombres distintos, se crean por separado y se anota en sus notas.

## Publicidad
Si el archivo trae una columna «Acepta publicidad» (o «LOPD») con un «no», queda guardado en su ficha y esa clienta no recibirá campañas.

En la misma pantalla puedes importar también tus **Servicios** y tus **Citas** futuras.`,
  },
  {
    slug: 'unir-fichas-duplicadas',
    category: 'clientas',
    title: 'Cómo unir dos fichas de la misma clienta',
    summary: 'Fusionar dos fichas duplicadas en una sola, con todo su historial.',
    pages: ['/dashboard/clients/*'],
    keywords: ['fusionar', 'duplicada', 'repetida', 'juntar', 'mezclar'],
    audience: 'managers',
    body: `A veces la misma persona acaba con dos fichas, por ejemplo una de la reserva online y otra creada en caja. Puedes unirlas en una sola.

1. Abre una de las dos fichas desde [Clientas](/dashboard/clients).
2. Baja hasta **Fichas duplicadas** y pulsa **Fusionar con otra clienta**.
3. Busca la otra ficha por nombre, email o teléfono y elígela.
4. Verás las dos lado a lado: cuál **Se conserva**, cuál **Se elimina** y el **Resultado**. Para conservar la otra, pulsa **Intercambiar**.
5. Pulsa **Fusionar…** y confirma.

Todo lo de la ficha que se elimina (citas, pagos, ventas, facturas, saldo, puntos, consentimientos…) pasa a la que se conserva, y los datos que le falten se completan con los de la otra. **No se puede deshacer.**

## Cuándo no deja fusionar
- Si una de las fichas está anonimizada (RGPD).
- Si la ficha que se conserva está desactivada: conserva la otra o actívala antes.
- Si la que se eliminaría está bloqueada y la otra no: conserva la bloqueada o desbloquéala antes.`,
  },
  {
    slug: 'copia-o-borrado-de-datos-de-una-clienta',
    category: 'clientas',
    title: 'Cómo dar a una clienta una copia de sus datos o borrarlos',
    summary: 'Descargar todo lo que el salón guarda de una clienta o anonimizar sus datos personales.',
    pages: ['/dashboard/clients/*'],
    keywords: ['RGPD', 'protección de datos', 'anonimizar', 'derecho al olvido', 'LOPD', 'descargar datos', 'privacidad'],
    audience: 'managers',
    body: `Si una clienta te pide una copia de sus datos o que los borres, hazlo desde su ficha, en el apartado **Protección de datos (RGPD)**. Solo la dirección del salón lo ve.

## Darle una copia
1. Abre su ficha en [Clientas](/dashboard/clients).
2. Pulsa **Descargar sus datos (RGPD)**. Se descarga un archivo con lo que el salón guarda de ella.
3. Entrégaselo por un medio seguro.

## Borrar sus datos
1. En el mismo apartado, pulsa **Anonimizar sus datos**.
2. Lee lo que se borra y lo que se conserva, y confirma con **Anonimizar**.

Se borran su nombre, email, teléfono, NIF, fecha de nacimiento, foto, alergias, notas y etiquetas, sus consentimientos y preferencias de promociones, sus conversaciones con la recepcionista, la lista de espera y los recordatorios. No volverá a recibir mensajes del salón.

Se conservan sus citas, pagos y facturas, sin datos que la identifiquen en la ficha. Las facturas ya emitidas no se modifican.

**No se puede deshacer.** Si también te pidió una copia, descárgala antes.

Ojo: eliminar a una clienta desde la lista no borra sus datos si tiene historial; solo la deja inactiva. Para borrarlos, usa **Anonimizar sus datos**.`,
  },
  {
    slug: 'lista-de-espera',
    category: 'clientas',
    title: 'Cómo apuntar clientas en la lista de espera y avisarlas',
    summary: 'Guardar a quien quiere un hueco que está lleno y avisarla cuando se libere, a mano o automáticamente.',
    pages: ['/dashboard/wait-list'],
    keywords: ['hueco libre', 'cancelación', 'notificar', 'agenda llena', 'aviso automático', 'esperando'],
    body: `En [Lista de espera](/dashboard/wait-list) apuntas a las clientas que quieren un hueco que ahora está lleno. Cuando se libere, les mandas un aviso con un enlace para reservarlo.

## Apuntar a una clienta
1. Pulsa **Añadir a la lista**.
2. Busca a la clienta y elige el servicio.
3. Si quieres, elige profesional, las fechas que le van bien (**Desde** y **Hasta**) y una nota. Si tienes varios locales, elige también el **Local** o deja **Cualquier local**.
4. Pulsa **Añadir**.

## Avisar de un hueco
1. Pulsa **Avisar** junto a la clienta.
2. Indica fecha, hora y profesional, y el local si tienes varios: el aviso dirá en cuál es el hueco. Si no pones fecha, el mensaje dirá que hay huecos disponibles.
3. Pulsa **Enviar aviso**.

Arriba ves por qué canales se puede avisar (email, SMS, WhatsApp) y, en cada clienta, qué pasó con el último aviso.

## Avisos automáticos
La dirección del salón puede marcar **Avisar automáticamente cuando se cancela una cita** (viene desactivado). Al cancelarse una cita se avisa a las 3 primeras clientas que esperan ese servicio y cuyas fechas encajan, por orden de llegada, solo de 9:00 a 21:00.

## Cuándo sale de la lista
Pasa sola a **Ha reservado** cuando reserva ese servicio. Caduca si las fechas que pidió ya han pasado o tras 90 días sin avisos ni cambios. También puedes **Descartar** o quitarla de la lista.`,
  },

  // ---- Equipo y servicios ---------------------------------------------------
  {
    slug: 'anadir-profesional',
    category: 'equipo-servicios',
    title: 'Cómo añadir a una persona a tu equipo',
    summary: 'Dar de alta a un profesional, qué servicios hace y qué pasa al desactivarlo.',
    pages: ['/dashboard/professionals'],
    keywords: ['profesional', 'empleada', 'trabajador', 'estilista', 'alta', 'desactivar', 'dar de baja', 'Profesionales'],
    audience: 'managers',
    body: `Tu equipo está en **Equipo y servicios → [Profesionales](/dashboard/professionals)**.

1. Pulsa **Añadir profesional**.
2. Rellena nombre, apellidos y email (obligatorios). Si quieres, añade teléfono, foto, biografía, cargo, especialidades y fecha de contratación.
3. En **Servicios**, marca los que hace.
4. Si usas Comisiones, pon su **Tasa de comisión** y su **Comisión de productos (%)**; vacías, se usa la del salón.
5. Pulsa **Crear profesional**.

Si tu plan no admite más profesionales activos, el panel te lo dirá al guardar. Para cambiar sus datos, pulsa el lápiz en su tarjeta.

Crear a alguien no le da acceso al panel: eso se hace aparte, con **Dar acceso al panel** en su tarjeta.

## Cuando alguien deja el salón
Pulsa el botón de encendido de su tarjeta (**Desactivar**). Deja de aparecer en las reservas online y en la recepcionista y, si entraba al panel, pierde el acceso. Sus citas pendientes no se cancelan ni se mueven: el aviso te dice cuántas tiene para que las pases a otra persona. Si vuelve, tendrás que darle acceso de nuevo.

Si pulsas **Eliminar** y tiene citas en su historial, se desactiva en lugar de borrarse.`,
  },
  {
    slug: 'dar-acceso-al-panel-al-equipo',
    category: 'equipo-servicios',
    title: 'Cómo dar acceso al panel a un profesional y qué puede ver',
    summary: 'Crear el usuario de un profesional, cambiar su contraseña o quitarle el acceso, y qué ve en el menú.',
    pages: ['/dashboard/professionals'],
    keywords: ['contraseña', 'usuario', 'login', 'entrar', 'permisos', 'roles', 'administrador', 'quitar acceso'],
    audience: 'managers',
    body: `Cada profesional puede entrar al panel con su propio usuario para ver y gestionar sus citas. Se lo das desde [Profesionales](/dashboard/professionals).

1. Comprueba que su ficha tiene un email propio: será su usuario.
2. En su tarjeta, en **Acceso al panel**, pulsa **Dar acceso al panel**.
3. Elige una contraseña (mínimo 8 caracteres), repítela y pulsa **Dar acceso**.
4. Copia el texto que aparece y pásaselo junto con la contraseña.

Con **Nueva contraseña** le cambias la contraseña. Con **Quitar acceso** se cierran sus sesiones y deja de poder entrar hasta que se lo vuelvas a dar.

## Qué ve un profesional
El acceso que das desde aquí es siempre de profesional. En su menú tiene Panel, Citas, Clientas, Lista de espera, TPV, Comparte tu página, Mis ausencias, Mis comisiones (en los planes que las incluyen) y Seguridad. Ve las citas en las que participa y solo las clientas que tienen alguna cita con él o ella.

No ve Analítica, Ajustes, Profesionales, Servicios, Pagos, Facturas ni las campañas: eso es de la dirección del salón. Las personas con rol de administración ven lo mismo que la cuenta principal, salvo **Plan y suscripción** y algunas opciones propias de esa cuenta.

Recomiéndale activar la verificación en dos pasos en **Seguridad**.`,
  },
  {
    slug: 'vacaciones-y-ausencias-del-equipo',
    category: 'equipo-servicios',
    title: 'Cómo pedir y aprobar vacaciones y días libres',
    summary: 'Cómo pide un profesional una ausencia y cómo la aprueba o rechaza la dirección del salón.',
    pages: ['/dashboard/solicitudes-ausencia', '/dashboard/mis-ausencias'],
    keywords: ['ausencia', 'Mis ausencias', 'Solicitudes de ausencia', 'baja', 'permiso', 'horas sueltas', 'rechazar'],
    body: `## Si eres profesional
1. Entra en [Mis ausencias](/dashboard/mis-ausencias).
2. En **Pedir una ausencia**, elige el tipo (vacaciones, día libre u otra) y las fechas. Si no es el día entero, quita **Todo el día** y pon las horas.
3. Añade una nota si quieres y pulsa **Enviar solicitud**.

Queda **Pendiente** hasta que la dirección del salón la apruebe o la rechace, y te avisamos en tus notificaciones. Mientras tanto tu agenda sigue abierta. Si estás de baja, avisa en el salón para que la registren. Puedes retirar una solicitud pendiente.

## Si diriges el salón
Las solicitudes llegan a **Equipo y servicios → [Solicitudes de ausencia](/dashboard/solicitudes-ausencia)**; el menú muestra cuántas hay pendientes.

1. Pulsa **Aprobar** o **Rechazar**. Puedes dejarle una nota o el motivo.
2. Si la ausencia coincide con citas, el panel te las enseña: puedes pasarlas a otra profesional libre o cancelarlas avisando a la clienta. No se cancelan solas.

Desde que se aprueba, en ese tiempo no se ofrecen citas online ni por la recepcionista.

Para apuntar tú una ausencia (por ejemplo, una baja) o cambiar una ya aprobada, ve a [Profesionales](/dashboard/professionals), pulsa **Horario y ausencias** en su tarjeta y baja hasta el apartado **Ausencias**.`,
  },
  {
    slug: 'crear-servicio',
    category: 'equipo-servicios',
    title: 'Cómo crear un servicio con su duración, precio y tiempo de limpieza',
    summary: 'Añadir un servicio, cómo se aplica el IVA a su precio y cómo decidir qué profesionales lo hacen.',
    pages: ['/dashboard/services'],
    keywords: ['catálogo', 'tarifa', 'IVA', 'buffer', 'categoría', 'reservable online', 'señal', 'quién lo hace'],
    audience: 'managers',
    body: `Tus servicios están en **Equipo y servicios → [Servicios](/dashboard/services)**.

1. Pulsa **Añadir servicio**.
2. Escribe el nombre, elige la categoría y, si quieres, una descripción.
3. Pon la **Duración (minutos)**, entre 5 y 600, y el **Precio (€)**.
4. En **Tiempo de limpieza después de la cita (min)** indica cuánto se bloquea la agenda tras cada cita (0 = nada).
5. En **Reserva online** decide si es **Reservable online**, la antelación mínima y máxima, si **Requiere tu confirmación** y si pides señal. La señal se ofrece cuando tienes tu cuenta de Stripe conectada en [Cobros online](/dashboard/settings/cobros-online).
6. Pulsa **Crear**.

## El IVA
El impuesto no se pone en cada servicio: se configura para todo el salón en [Cumplimiento fiscal español](/dashboard/settings/fiscal), con el tipo por defecto y la casilla **Mis precios ya incluyen el impuesto**. Si no está marcada, al escribir el precio verás cuánto pagarán las clientas con el impuesto incluido.

## Quién hace cada servicio
Se marca en cada profesional: en [Profesionales](/dashboard/professionals), pulsa el lápiz y marca sus **Servicios**. Si ningún profesional tiene marcado un servicio, se puede reservar con cualquiera del equipo.

## Quitar un servicio
Desactívalo con su interruptor. Si lo eliminas y tiene citas en su historial, se desactiva en lugar de borrarse.`,
  },

  // ---- Informes y comisiones ------------------------------------------------
  {
    slug: 'que-significa-cada-dato-de-analitica',
    category: 'informes',
    title: 'Qué significa cada dato de Analítica',
    summary: 'Cómo se calculan los ingresos, las citas, las clientas nuevas, la ocupación y las tasas de Analítica.',
    pages: ['/dashboard/analytics'],
    keywords: ['estadísticas', 'ingresos', 'ocupación', 'retención', 'ticket medio', 'cancelaciones', 'no presentadas', 'métricas'],
    audience: 'managers',
    body: `[Analítica](/dashboard/analytics) calcula las cifras con tus datos. Elige el período arriba: cada dato se compara con el período anterior y, junto a cada uno, puedes ver qué cuenta.

## Resumen
- **Ingresos de citas**: lo cobrado de las citas del período, IVA incluido, por el día de la cita. No incluye lo pagado con puntos; sí lo que el salón se quedó de citas canceladas o no presentadas.
- **Total de citas**: citas con fecha en el período, sin las canceladas.
- **Nuevas clientas**: las que completaron su primera visita en el período. Las importadas que aún no han venido no cuentan.
- **Valor medio por cita**: ingresos entre el número de citas cobradas.
- **Ventas en caja (sin cita)**: productos y servicios cobrados en caja sin cita, descontadas devoluciones. **Ingresos + caja** suma ambas cosas.
- **Ocupación**: minutos reservados sobre los minutos de trabajo según el horario de cada profesional. Quien no tiene horario no cuenta.
- **Tasas** de finalización, cancelación y no presentación: sobre las citas ya cerradas con fecha hasta ayer.

## Profesionales y Clientas
Estas pestañas están en los planes Pro y Empresa. **Profesionales** muestra lo cobrado por cada uno (IVA incluido), sus citas y sus tasas; no coincide con Comisiones, que calcula sobre la base comisionable. **Clientas** muestra las atendidas, las recurrentes y la **Tasa de retención**.

## Cuánto historial
El período más largo depende del plan: 3 meses en Esencial, 6 en Pro y 12 en Empresa.`,
  },
  {
    slug: 'como-se-calculan-las-comisiones',
    category: 'informes',
    title: 'Cómo se calculan las comisiones',
    summary: 'Qué genera comisión, qué porcentaje se aplica, sobre qué importe y qué pasa con las devoluciones.',
    pages: ['/dashboard/commissions', '/dashboard/mis-comisiones'],
    keywords: ['porcentaje', 'comisión por defecto', 'base sin IVA', 'Mis comisiones', 'devolución', 'productos', 'nóminas'],
    plans: ['pro', 'empresa'],
    body: `La comisión de cada profesional sale de dos sitios:
- **Citas** completadas y cobradas: para el profesional de la cita.
- **Ventas en caja sin cita**: servicios y productos, para el profesional indicado en la venta. Los servicios vendidos sin indicar quién los hizo no generan comisión para nadie.

## Qué porcentaje se aplica
Primero el del profesional: **Tasa de comisión** (servicios) y **Comisión de productos (%)**, en su tarjeta de [Profesionales](/dashboard/professionals). Si está vacío, el del salón, en [Comisiones](/dashboard/commissions) → **Ajustes**: **Comisión por defecto (%)** y **Comisión de productos por defecto (%)**. Un 0 vale como porcentaje: sin comisión.

## Sobre qué importe
En **Ajustes** eliges **Comisión sobre**: **Base sin IVA** o **Precio con IVA**. El cambio se aplica a lo que aún no se ha pagado; los pagos hechos no cambian.

Si cambias un porcentaje, el nuevo cuenta desde ese día: lo hecho antes sigue con el anterior, aunque se cobre después. Si era un error, marca **Aplicarlo también a las comisiones pendientes de pagar** al guardar: cambia lo que estaba con el porcentaje anterior y aún no has pagado.

## Devoluciones
Lo que se devuelve deja de generar comisión. Si la devolución llega después de pagar la comisión, aparece un **Ajuste por devolución** que se descuenta en el siguiente pago.

## Si eres profesional
En [Mis comisiones](/dashboard/mis-comisiones) ves lo que llevas generado, lo pendiente hasta hoy (con los ajustes) y **Tus pagos**. Si te dice que tu usuario no está vinculado a una ficha de profesional, pide al salón que lo revise.`,
  },
  {
    slug: 'pagar-comisiones',
    category: 'informes',
    title: 'Cómo pagar las comisiones a tu equipo',
    summary: 'Marcar como pagadas las comisiones de un profesional, sacar el informe de nóminas y deshacer un pago.',
    pages: ['/dashboard/commissions'],
    keywords: ['liquidar', 'marcar como pagadas', 'informe de nóminas', 'extracto', 'deshacer pago', 'fin de mes', 'CSV'],
    plans: ['pro', 'empresa'],
    audience: 'managers',
    body: `En [Comisiones](/dashboard/commissions), la pestaña **Resumen de comisiones** muestra lo pendiente y lo pagado este mes de cada profesional. KiraRoom no hace transferencias: pagas como siempre y aquí lo anotas.

## Anotar un pago
1. En la tarjeta del profesional, pulsa **Pagar comisión**.
2. En **Pagar hasta**, elige la fecha: **Hoy**, **Fin del mes pasado** u otra.
3. Revisa el importe pendiente hasta esa fecha, con los ajustes por devolución.
4. Pulsa **Marcar como pagadas**.

## Informe de nóminas
En la pestaña **Informe de nóminas**, elige **Fecha inicio** y **Fecha fin** y pulsa **Generar informe**: verás ventas, comisión y lo pagado de cada profesional en ese período. **Ver extracto** muestra el detalle de uno y **Descargar CSV** te lo lleva a Excel. Este informe es solo para consultar: no paga nada.

## Deshacer un pago
La pestaña **Pagos** guarda el historial. Si te equivocaste, **Deshacer último pago** devuelve a pendiente las partidas del último pago de ese profesional. Queda anotado quién lo deshizo.

## Porcentajes
Los de cada profesional y los del salón se explican en «Cómo se calculan las comisiones».`,
  },
  {
    slug: 'descargar-datos-en-csv',
    category: 'informes',
    title: 'Cómo descargar tus citas, pagos y otros datos en CSV',
    summary: 'Dónde exportar citas, pagos, comisiones y facturas, y cómo descargar todos los datos del salón.',
    pages: ['/dashboard/payments', '/dashboard/analytics', '/dashboard/commissions'],
    keywords: ['exportar', 'Excel', 'exportación', 'copia de seguridad', 'gestoría', 'listado', 'backup', 'informe'],
    audience: 'managers',
    body: `Puedes descargar tus datos en archivos CSV, que se abren con Excel. Estas descargas son de la dirección del salón.

- **Citas y pagos de un período**: en [Analítica](/dashboard/analytics), elige el período y pulsa **Exportar** → **Citas del período (CSV)** o **Pagos cobrados en el período (CSV)**.
- **Pagos con filtros**: en [Pagos](/dashboard/payments), pestaña **Todos los pagos**, aplica los filtros y pulsa **Exportar CSV**.
- **Comisiones**: en [Comisiones](/dashboard/commissions) → **Informe de nóminas** → **Descargar CSV** (planes Pro y Empresa).
- **Facturas emitidas para tu gestoría**: en [Contabilidad](/dashboard/settings/accounting), con **Descargar CSV** o **Descargar Excel**.

## Todos tus datos de una vez
La cuenta principal del salón puede descargar todas sus clientas, citas, pagos, servicios, equipo y tarjetas regalo en [Seguridad](/dashboard/settings/seguridad): en el apartado **Borrar mi salón**, bajo **Antes, descarga tus datos**, hay un botón para cada uno.

Descargar estos archivos no borra nada. El salón solo se borra si después lo pides tú expresamente, con tu contraseña.`,
  },
  {
    slug: 'informe-consolidado-por-local',
    category: 'informes',
    title: 'Cómo comparar tus locales en el informe consolidado',
    summary: 'Ver ingresos, citas y ocupación de cada local lado a lado, y filtrar Analítica por local.',
    pages: ['/dashboard/multi-location', '/dashboard/analytics'],
    keywords: ['multi-local', 'varios locales', 'sucursales', 'centros', 'por local', 'cadena', 'Empresa'],
    plans: ['empresa'],
    audience: 'managers',
    body: `Con el plan Empresa puedes comparar tus locales en **Ajustes → [Multi-local](/dashboard/multi-location)**. El **Informe consolidado** aparece cuando tienes al menos dos locales activos.

1. Abre [Multi-local](/dashboard/multi-location) y baja hasta **Informe consolidado**.
2. Elige el **Período**: este mes, el pasado, los últimos 30 días o los últimos 3, 6 o 12 meses.
3. Compara cada local: **Ingresos**, **Citas**, **Cobradas**, **Ticket medio**, **Ocupación** y **Servicios más vendidos**, con el **Total** de todos.

Usa los mismos cálculos que Analítica. Cada cita cuenta en su local; si no tiene, en el local principal de su profesional. Las citas cuyo profesional no tiene local principal salen en **Sin local asignado**. La ocupación usa el horario de los profesionales de cada local.

## Un solo local en Analítica
En [Analítica](/dashboard/analytics) puedes elegir un **Local** para ver solo sus cifras, o pulsar **Ver por local** para venir a este informe. Si exportas con un local elegido, el archivo trae sus citas y los cobros de esas citas; las ventas en caja sin cita no se incluyen porque no tienen local.`,
  },
];
