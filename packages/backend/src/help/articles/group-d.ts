import type { HelpArticle } from '../help-article';

/**
 * Caja y cobros, Facturas y Verifactu: written from what the panel and the
 * backend do (pos, payments, gift-cards, invoices, accounting). Money and
 * tax: when the code does not say it, the article does not either.
 */
export const GROUP_D_ARTICLES: HelpArticle[] = [
  // ------------------------------------------------------------------ caja
  {
    slug: 'cobrar-en-caja',
    category: 'caja',
    title: 'Cómo cobrar una cita o una venta en la caja',
    summary: 'Los pasos para cobrar en Caja: citas, servicios sin cita y productos, con una o varias formas de pago.',
    pages: ['/dashboard/pos', '/dashboard/appointments/*'],
    keywords: ['TPV', 'ticket', 'cobro', 'efectivo', 'datáfono', 'bizum', 'cambio', 'venta rápida', 'pagar'],
    body: `Todo se cobra desde [Caja](/dashboard/pos) (en el menú, Caja y ventas › TPV).

1. Para cobrar una cita, pulsa **Cobrar citas**, busca a la clienta o filtra por fecha, marca la cita (o varias) y pulsa **Elegir**. Entra en el ticket lo que queda pendiente: si pagó una señal, ya está descontada.
2. Para una venta sin cita, toca los servicios o, en la pestaña **Productos**, los productos. La clienta es opcional: **Añadir clienta · Clienta sin ficha**.
3. Elige la forma de pago: **Efectivo**, **Tarjeta**, **Bizum**, **Transferencia** o **Tarjeta regalo** (y **Cartera** si has elegido clienta). En efectivo, escribe lo **Entregado** y verás el **Cambio**. Para pagar con dos formas, pulsa **+ Otra forma de pago**.
4. Pulsa **Cobrar** con el importe. Se abre el ticket para **Imprimir** (o **Enviar por email**, si eres de la dirección del salón).

## Bueno saber

- **Tarjeta** es el datáfono del salón: KiraRoom apunta el cobro, no cobra la tarjeta.
- Para cobrar en efectivo la caja tiene que estar abierta (**Abrir caja**). Con tarjeta o Bizum puedes cobrar igualmente.
- **Venta rápida**, debajo de cada servicio, cobra solo ese servicio con una forma de pago, sin tocar el ticket que estás preparando.
- Si cobras un servicio sin tener ficha de profesional, elige en la línea quién lo hizo, para que su comisión sea de alguien.
- Cobrar una cita no la marca como completada.`,
  },
  {
    slug: 'productos-y-stock',
    category: 'caja',
    title: 'Cómo añadir productos y controlar el stock',
    summary: 'Dar de alta los productos que vendes en caja, sus unidades y el aviso de poco stock.',
    pages: ['/dashboard/pos/products'],
    keywords: ['inventario', 'existencias', 'unidades', 'referencia', 'champú', 'reventa', 'poco stock', 'almacén'],
    audience: 'managers',
    body: `Los productos se gestionan en [Productos](/dashboard/pos/products) (Caja y ventas › Productos).

1. Pulsa **Añadir producto**.
2. Rellena el **Nombre** y el **Precio (€)**. El precio va como los de tus servicios: con o sin IVA, según tu ajuste en Cumplimiento fiscal español.
3. Si quieres, añade **Descripción**, **Referencia**, **Categoría** y **Precio de coste (€)**.
4. Escribe las **Unidades en stock** y el **Aviso de poco stock** (5 si lo dejas vacío).
5. Guarda.

## Cómo se mueve el stock

- Cada venta en [Caja](/dashboard/pos) resta las unidades. La caja no deja vender más de las que hay: el producto sale como **Sin stock**.
- En una devolución, si eliges los productos devueltos, vuelven al stock.
- Si cuentas el almacén y no cuadra, pulsa **Editar** y escribe las unidades reales: la diferencia queda anotada como recuento.
- Marca **Solo con poco stock** para ver lo que hay que reponer.

## Quitar un producto

Pulsa **Eliminar**. Si ya se ha vendido o tiene movimientos de stock, no se borra: se desactiva, deja de salir en la caja y su historial se conserva.

Para volver a venderlo, o para retirarlo sin eliminarlo, pulsa **Editar** y marca o desmarca **A la venta en la caja**.`,
  },
  {
    slug: 'descuentos-en-caja',
    category: 'caja',
    title: 'Cómo aplicar un descuento al cobrar',
    summary: 'Descuentos por línea o en todo el ticket, códigos promocionales y el límite de descuento del equipo.',
    pages: ['/dashboard/pos$'],
    keywords: ['rebaja', 'oferta', 'porcentaje', 'código promocional', 'cupón', 'dto', 'límite', 'personal'],
    body: `Los descuentos se ponen en el ticket de [Caja](/dashboard/pos), antes de cobrar.

1. Debajo de una línea, pulsa **+ Descuento** para descontar solo esa línea. Debajo de las líneas hay otro **+ Descuento** para todo el ticket.
2. Elige **%** o **€**, escribe la cantidad y, si quieres, el **Motivo**.
3. Pulsa **Aplicar**. El total se recalcula.
4. Al pulsar **Cobrar**, el panel te pide confirmarlo con **Cobrar con descuento**. El descuento queda registrado a tu nombre.

## Códigos promocionales

Si la clienta trae un código de Promociones, escríbelo en **Código promocional** y pulsa **Aplicar**. Se aplica después de los descuentos manuales y antes de los puntos, y no cuenta en el límite de descuento del equipo.

## Límite para el equipo

La dirección del salón y los administradores pueden descontar siempre. Para el resto del equipo, la dirección pulsa **Descuentos del personal** en Caja y pone el **Máximo por línea** en %: cuenta la suma del descuento de la línea y el del ticket. Con 0, el equipo no puede descontar.

## Citas ya facturadas

Si la cita ya tiene su factura emitida, la caja emite sola una rectificativa por el descuento. Si el descuento no cabe en ella, la caja no deja cobrarlo: cóbrala sin descuento o con uno menor.`,
  },
  {
    slug: 'abrir-y-cerrar-la-caja',
    category: 'caja',
    title: 'Cómo abrir la caja y hacer el cierre de caja',
    summary: 'Abrir la caja con el fondo, apuntar entradas y salidas de dinero y hacer el arqueo al final del día.',
    pages: ['/dashboard/pos$'],
    keywords: ['arqueo', 'cierre', 'cuadrar', 'fondo de caja', 'cajón', 'efectivo', 'descuadre', 'a ciegas', 'fin del día'],
    body: `La caja (el cajón del efectivo) se abre y se cierra desde [Caja](/dashboard/pos). Solo hay una caja abierta a la vez en el salón.

## Abrir

Escribe el **Fondo de caja (€)**, el cambio que hay en el cajón (te recuerda lo que quedó en el último cierre), y pulsa **Abrir caja**. Sin caja abierta no se puede cobrar en efectivo.

## Durante el día

Para meter o sacar dinero (cambio, pago a un proveedor, ingreso en el banco), pulsa **Movimiento de caja**, elige **Entrada** o **Salida**, escribe el importe y el **Motivo**, y pulsa **Guardar movimiento**.

## Cerrar (arqueo)

1. Pulsa **Cerrar caja**.
2. Cuenta el efectivo del cajón (puedes usar **Contar por monedas y billetes**) y escríbelo en **Efectivo contado (€)**.
3. Mira la **Diferencia**: **Cuadra**, **Falta** o **Sobra**. Lo cobrado con tarjeta, Bizum y demás aparece aparte para cuadrarlo con el datáfono.
4. Añade notas si hace falta y pulsa **Revisar y cerrar** y luego **Cerrar caja**. La diferencia queda registrada a tu nombre.

## Cierre a ciegas

Si no eres de la dirección del salón, no ves lo esperado ni la diferencia: solo cuentas y escribes el efectivo. Después puedes imprimir tu justificante y la dirección revisa el cierre.

La dirección ve todos los cierres en **Historial de cajas**, con fechas, y puede abrirlos e imprimirlos.

## Si se contó mal

Un cierre no se puede cambiar. La persona propietaria del salón puede abrirlo en **Historial de cajas** y pulsar **Corregir el recuento**: escribe el efectivo que había de verdad y qué pasó. La nota queda debajo del cierre con la fecha y su nombre.`,
  },
  {
    slug: 'ver-cobros-y-devolver',
    category: 'caja',
    title: 'Cómo ver los cobros del salón y devolver uno',
    summary: 'La lista de Pagos, sus filtros y cómo registrar una devolución total o parcial.',
    pages: ['/dashboard/payments', '/dashboard/appointments/*'],
    keywords: ['reembolso', 'devolución', 'pagos', 'historial', 'exportar', 'señal', 'abono', 'cobro duplicado'],
    audience: 'managers',
    body: `En [Pagos](/dashboard/payments) están todos los cobros del salón: los de la caja y los pagados online al reservar. Puedes filtrar por estado, forma de pago y fechas, y descargarlos con **Exportar CSV**. **Ingresos** es lo cobrado, ya descontadas las devoluciones.

## Devolver un cobro

1. Busca el cobro en Pagos y pulsa **Reembolsar**, o en [Caja](/dashboard/pos), en **Cobros de hoy**, pulsa **Devolver**.
2. Si es una venta de caja, puedes elegir las líneas y unidades que se devuelven: los productos elegidos vuelven al stock. Si no eliges líneas, se devuelve solo un importe y el stock no cambia.
3. Revisa el importe (como mucho, lo que queda por devolver) y escribe el **Motivo**.
4. Pulsa **Devolver**.

## Dónde va el dinero

- El efectivo sale de la caja: tiene que estar abierta y cuenta en su arqueo.
- Tarjeta, Bizum o transferencia: KiraRoom solo lo apunta; el dinero lo devuelves tú desde tu datáfono o tu banco.
- Cartera o tarjeta regalo: el importe vuelve a la cartera o a la tarjeta.
- Un pago online al reservar se devuelve a través de Stripe.

## La factura no cambia

La devolución no modifica la factura ya emitida. Si la venta o la cita tenía factura, el panel te lo avisa: emite la rectificativa desde [Facturas](/dashboard/billing/invoices).`,
  },
  {
    slug: 'tarjetas-regalo',
    category: 'caja',
    title: 'Cómo vender y cobrar con tarjetas regalo',
    summary: 'Vender una tarjeta regalo en caja, pagar con ella y gestionarlas en Tarjetas regalo.',
    pages: ['/dashboard/gift-cards'],
    keywords: ['bono regalo', 'cheque regalo', 'gift card', 'saldo', 'código', 'canjear', 'regalar', 'caducidad'],
    plans: ['pro', 'empresa'],
    body: `## Venderla

1. En [Caja](/dashboard/pos), pulsa **Vender tarjeta regalo**.
2. Escribe el **Importe (€)** (de 1 € a 10.000 €) y, si quieres, para quién es, su email y un mensaje.
3. Pulsa **Añadir al ticket** y cobra como siempre.

La tarjeta no lleva IVA al venderla: se aplica cuando se gasta en un servicio o producto. Si pusiste un email, se envía al cobrar. Por defecto vale 2 años.

## Pagar con ella

En la forma de pago de Caja, elige **Tarjeta regalo**, escribe el código y pulsa **Ver saldo**. Si no llega para todo, el resto se cobra con otra forma de pago.

## Gestionarlas

En [Tarjetas regalo](/dashboard/gift-cards) la dirección del salón ve todas: código, saldo, caducidad y estado. Al abrir una ves sus movimientos, puedes cambiar la fecha de caducidad o desactivarla (su saldo ya no se podrá usar).

- **Nueva tarjeta regalo** crea una tarjeta sin cobrarla, por ejemplo para regalarla. Para venderla, hazlo desde Caja, así el cobro queda registrado.
- **Canjear** descuenta saldo de una tarjeta sin pasar por Caja: no crea un cobro. Para que una clienta pague con su tarjeta, mejor hazlo en Caja.`,
  },

  // -------------------------------------------------------------- facturas
  {
    slug: 'como-se-crean-las-facturas',
    category: 'facturas',
    title: 'Cómo se hacen las facturas de tus ventas y citas',
    summary: 'Qué factura emite KiraRoom sola al cobrar en caja y al completar una cita, y dónde encontrarlas.',
    pages: ['/dashboard/billing/invoices'],
    keywords: ['factura simplificada', 'ticket', 'serie T', 'facturación automática', 'NIF', 'razón social', 'emitir'],
    audience: 'managers',
    body: `## Ventas en caja

Al cobrar en [Caja](/dashboard/pos) servicios sin cita o productos, KiraRoom emite sola una **factura simplificada** (serie T). Hasta 3.000 € con impuestos; por encima hace falta una factura completa: elige a la clienta y añade su NIF en su ficha, o la caja no deja cobrar. Las citas del ticket no van en esa factura: tienen la suya.

## Citas

La factura de una cita se emite cuando la cita se marca como **completada**, si has elegido **Sí, una por cada cita completada** en [Cumplimiento fiscal español](/dashboard/settings/fiscal). Cobrar la cita en caja no la completa. Si no, KiraRoom no factura las citas: haz la factura con **Hacer factura** en la cita, o con **Nueva factura**.

## Si facturas con otro sistema

No tienes que facturar con KiraRoom: mira [Cómo usar KiraRoom si facturas con otro sistema](/dashboard/ayuda/facturo-con-otro-sistema).

## Datos del salón

Toda factura tiene que llevar el NIF, la razón social y la dirección fiscal del salón. Si falta alguno, verás el aviso «Faltan datos del salón para tus facturas» en Caja y en Facturas. Mientras tanto, la caja cobra igualmente; según el aviso, la factura sale sin esos datos (y no es válida) o no se emite. Complétalos cuanto antes.

## Dónde están

En [Facturas](/dashboard/billing/invoices) (Caja y ventas › Facturas). Busca por número, cliente o NIF, filtra por fechas o por **Emitida** y **Anulada**, y usa los iconos de cada fila para **Descargar PDF** o **Enviar por email**.`,
  },
  {
    slug: 'hacer-una-factura-a-mano',
    category: 'facturas',
    title: 'Cómo hacer una factura a mano',
    summary: 'Crear una factura desde Nueva factura, con los datos del receptor y sus líneas, y enviarla.',
    pages: ['/dashboard/billing/invoices/new', '/dashboard/billing/invoices'],
    keywords: ['nueva factura', 'factura completa', 'receptor', 'CIF', 'NIE', 'líneas', 'enviar factura', 'PDF'],
    audience: 'managers',
    body: `1. En [Facturas](/dashboard/billing/invoices), pulsa **Nueva factura**.
2. **Serie**: déjala vacía para usar tu serie por defecto. La R y la T están reservadas para rectificativas y tickets.
3. **Fecha**: es siempre la de hoy. No se pueden emitir facturas con otra fecha.
4. **Receptor**: elige una clienta registrada o escribe los datos a mano. El nombre es obligatorio; añade el NIF/CIF/NIE si te lo piden.
5. **Líneas**: para cada una, descripción, cantidad, precio unitario, descuento % si lo hay y el tipo de impuesto (tiene que ser uno de tu régimen, por ejemplo 21, 10, 4 o 0 en IVA). Encima de las líneas verás si los precios van con el impuesto incluido o sin él, según tus Ajustes fiscales.
6. Añade notas si quieres y pulsa **Crear factura**.

## Enviarla o descargarla

En la lista, usa los iconos de la fila: **Descargar PDF** o **Enviar por email**. Se envía el PDF adjunto, en nombre del salón, al email de la clienta o a la dirección que escribas.

Una factura emitida no se puede editar. Si algo está mal, corrígela con una rectificativa o, si se emitió por error, anúlala.`,
  },
  {
    slug: 'rectificar-o-anular-una-factura',
    category: 'facturas',
    title: 'Cómo corregir una factura: rectificativa o anulación',
    summary: 'Cuándo emitir una factura rectificativa y cuándo anular, y cómo hacerlo en Facturas.',
    pages: ['/dashboard/billing/invoices'],
    keywords: ['rectificativa', 'abono', 'anular', 'error en factura', 'devolución', 'serie R', 'corregir'],
    audience: 'managers',
    body: `Una factura emitida no se edita. Hay dos formas de corregirla, las dos desde los iconos de cada fila en [Facturas](/dashboard/billing/invoices).

## Emitir rectificativa

Para cuando la venta existió pero hay que corregir algo o devolver dinero.

1. Pulsa **Emitir rectificativa** en la factura.
2. Elige qué abonas: **Toda la factura**, **Algunas líneas** (y cuántas unidades) o **Un importe** (con el impuesto incluido, su tipo y un concepto).
3. Escribe el **Motivo** y pulsa **Continuar**.
4. Confirma con **Emitir rectificativa**.

La rectificativa va en la serie R, queda enlazada a la original y la original no cambia. Una vez emitida no se puede borrar: si te equivocas, tendrás que emitir otra.

## Anular factura

Solo si la factura se emitió por error (duplicada, datos equivocados). Pulsa **Anular factura**, escribe el motivo y confirma. No se puede anular una factura que tiene rectificativas emitidas: anula antes las rectificativas.

## Después de una devolución

Devolver un cobro en Caja o en Pagos no toca la factura: emite tú la rectificativa por lo devuelto. En cambio, un descuento en caja sobre una cita ya facturada genera su rectificativa solo.

Si dudas entre rectificar o anular, consúltalo con tu gestoría.`,
  },
  {
    slug: 'datos-fiscales-del-salon',
    category: 'facturas',
    title: 'Cómo poner los datos fiscales del salón',
    summary: 'NIF, razón social, serie, impuesto y precios con o sin IVA en Cumplimiento fiscal español.',
    pages: ['/dashboard/settings/fiscal'],
    keywords: ['NIF', 'CIF', 'razón social', 'IVA', 'IGIC', 'IPSI', 'serie', 'precios con IVA', 'ajustes fiscales'],
    audience: 'owner',
    body: `Los datos fiscales están en [Cumplimiento fiscal español](/dashboard/settings/fiscal), dentro de Ajustes. Los administradores pueden verlos; solo quien dirige el salón puede cambiarlos.

1. **NIF / CIF / NIE del emisor**: elige el tipo y escribe el número. Se comprueba al guardar.
2. **Razón social**: el nombre legal del salón o de la persona titular.
3. **Serie por defecto**: de 1 a 4 letras o números (si no pones nada, A). La R y la T están reservadas.
4. **Régimen fiscal del territorio**: IVA en península y Baleares, IGIC en Canarias, IPSI en Ceuta y Melilla. Al cambiarlo se ajusta el tipo por defecto.
5. **Tipo de IVA por defecto** (o de IGIC o IPSI, según tu régimen). Si es el 0 %, aparece **Qué significa el 0 % en tus facturas**: la exención que elijas sale escrita en las facturas nuevas. Pregunta a tu gestoría cuál es la tuya.
6. **Mis precios ya incluyen el impuesto**: se aplica a las facturas de citas y de caja. Ojo: cambiarlo cambia lo que pagan tus clientas, y el aviso de confirmación te muestra el antes y el después.
7. **¿Con qué haces tus facturas?**: **Con KiraRoom**, o **Facturo con otro sistema** si las haces en otro programa. En ese caso KiraRoom no hace ninguna factura nueva.
8. **¿Factura automática de cada cita?** (solo si facturas con KiraRoom): elige si KiraRoom hace una factura por cada cita completada o si las haces a mano. Una factura emitida no se borra: se rectifica.
9. Pulsa **Guardar**. Si cambias el NIF, la serie, el régimen, los precios con impuesto o con qué facturas, te pide confirmarlo con **Guardar cambios**.

Las facturas ya emitidas no cambian: conservan su NIF, su serie, su impuesto y sus importes.

La dirección fiscal (calle, código postal y ciudad) se rellena en [Datos del salón](/dashboard/settings/salon).

Qué tipo y qué régimen te corresponden no lo decide KiraRoom: consúltalo con tu gestoría.`,
  },
  {
    slug: 'verifactu-y-ticketbai',
    category: 'facturas',
    title: '¿KiraRoom envía mis facturas a Hacienda con Verifactu o TicketBAI?',
    summary: 'Qué hace hoy KiraRoom con Verifactu, TicketBAI y SII, y cómo comprobarlo en tu panel.',
    pages: ['/dashboard/settings/fiscal', '/dashboard/billing/invoices'],
    keywords: ['VERI*FACTU', 'AEAT', 'Hacienda', 'TicketBAI', 'SII', 'certificado digital', 'QR', 'País Vasco'],
    audience: 'managers',
    body: `KiraRoom emite tus facturas, pero el envío a Hacienda todavía no está disponible.

## Cómo comprobarlo

En [Cumplimiento fiscal español](/dashboard/settings/fiscal), en **Régimen**, mientras el envío no esté disponible solo se puede elegir **Sin régimen fiscal**, y la página lo dice: «El envío de facturas a la AEAT (Verifactu, TicketBAI o SII) todavía no está disponible». En [Facturas](/dashboard/billing/invoices), la columna **Fiscal** dice **Sin fiscalidad**.

Eso significa que tus facturas se numeran y guardan en KiraRoom, pero no se envían a la AEAT ni a las diputaciones forales, y no llevan el QR de VERI*FACTU.

## TicketBAI y SII

TicketBAI (País Vasco) y SII tampoco están disponibles.

## Certificado digital

En la misma página, quien dirige el salón puede subir ya el certificado del salón (archivo .p12 o .pfx y su contraseña). Se guarda cifrado, pero hoy no se usa para enviar nada.

## Cuando se active

Se podrá elegir **Verifactu (nacional)** en **Régimen**. Para activarlo hará falta el NIF del salón, un certificado electrónico propio y elegir qué significa el 0 % en tus facturas. Una vez activado, se mantiene hasta el 31 de diciembre, y las facturas emitidas antes no se envían.

Qué obligaciones y plazos tienes tú con Verifactu o TicketBAI: consúltalo con tu gestoría.`,
  },
  {
    slug: 'facturo-con-otro-sistema',
    category: 'facturas',
    title: 'Cómo usar KiraRoom si facturas con otro sistema',
    summary: 'No es obligatorio facturar con KiraRoom: qué cambia al elegir «Facturo con otro sistema» y qué te toca hacer a ti.',
    pages: ['/dashboard/settings/fiscal'],
    keywords: ['desactivar facturas', 'desactivar facturación', 'otro programa', 'asesor', 'gestoría', 'sin factura', 'obligatorio facturar', 'recibo', 'factura duplicada'],
    audience: 'managers',
    body: `No es obligatorio facturar con KiraRoom. Puedes usarlo para la agenda, las clientas y los cobros, y seguir haciendo tus facturas con otro programa o con tu asesor.

## Cómo se activa

Solo puede hacerlo quien dirige el salón.

1. Abre [Cumplimiento fiscal español](/dashboard/settings/fiscal).
2. En **¿Con qué haces tus facturas?**, elige **Facturo con otro sistema**.
3. Pulsa **Guardar** y confirma con **Guardar cambios**.

## Qué cambia

- La **caja** cobra igual, pero no hace factura. En su lugar da un **Recibo de cobro** que dice que no es una factura.
- Las **citas** completadas no se facturan y desaparece **Hacer factura**.
- En [Facturas](/dashboard/billing/invoices) no se pueden crear facturas nuevas. Las que ya se emitieron se conservan: puedes descargarlas, rectificarlas o anularlas.
- Los borradores del modelo 303 o 420 y los ingresos del 130 no incluyen las facturas de tu otro programa: no los uses para presentar.

## Qué te toca a ti

Cada venta sigue necesitando su factura o su ticket: hazlo en tu otro programa. El recibo de KiraRoom no lo sustituye.

## Si solo quieres que tu asesor tenga las facturas

No hace falta desactivar nada: factura con KiraRoom y pásale el libro de facturas. Mira [Cómo pasar las facturas a tu gestoría](/dashboard/ayuda/contabilidad-y-gestoria).

## Volver a facturar con KiraRoom

Elige **Con KiraRoom** en el mismo sitio. Lo que cobraste mientras tanto no se factura solo.`,
  },
  {
    slug: 'contabilidad-y-gestoria',
    category: 'facturas',
    title: 'Cómo pasar las facturas a tu gestoría',
    summary: 'Descargar el libro de facturas emitidas, conectar Holded y preparar los borradores de los modelos trimestrales.',
    pages: ['/dashboard/settings/accounting'],
    keywords: ['gestor', 'contabilidad', 'libro de facturas', 'Excel', 'Holded', 'modelo 303', 'modelo 130', 'trimestre'],
    audience: 'managers',
    body: `Todo está en [Contabilidad](/dashboard/settings/accounting), dentro de Ajustes.

## Libro de facturas emitidas

1. Elige **Desde** y **Hasta** (como mucho un año por descarga).
2. Pulsa **Descargar Excel** o **Descargar CSV**.

Lleva una línea por factura y tipo de impuesto: fecha, serie y número, NIF y nombre del cliente, impuesto, tipo, base imponible, cuota y total. No incluye borradores ni facturas anuladas. Sirve para Sage, A3, NCS o cualquier gestoría.

## Holded

Si usáis Holded, quien dirige el salón pega la clave API de Holded y pulsa **Conectar Holded**. Cada factura llega a Holded como borrador, con el mismo número. Las rectificativas no se envían solas: van en el libro de facturas.

## Borradores de los modelos

- **Modelo 303 (IVA) trimestral** (o **Modelo 420 (IGIC)** en Canarias): elige año y trimestre y pulsa **Generar borrador**. Sale de las facturas emitidas en KiraRoom; no incluye el IVA de tus compras ni lo que no hayas facturado aquí. KiraRoom no lo presenta.
- **Ingresos para tu modelo 130**: lo facturado sin impuesto y restando rectificativas, por trimestre y acumulado (cuando el NIF es de persona física).

Son borradores: revísalos y preséntalos con tu gestoría.`,
  },
];
