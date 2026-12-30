import type { Metadata } from "next";
import {
  CONVERSATION_RETENTION_MONTHS,
  COPILOT_CONVERSATION_RETENTION_DAYS,
  KIRAROOM_OWNER,
  SUB_PROCESSORS,
} from "@/lib/salon-legal";

// Its own title: it showed the root layout's, in English.
export const metadata: Metadata = { title: "Términos del servicio · KiraRoom" };

export default function TermsPage() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "32px 16px", lineHeight: 1.6 }}>
      <h1 style={{ fontSize: 28, fontWeight: 700, marginBottom: 8 }}>
        Términos del Servicio
      </h1>
      <p style={{ color: "#64748b", marginBottom: 16 }}>
        Última actualización: 30 de diciembre de 2026
      </p>
      {/* The figures below (days, messages, months) are written out on
          purpose: changing one is a new version of the terms.
          signup-audit.spec.ts compares them with the code. */}
      <Section title="Qué cambia respecto a la versión del 5 de noviembre de 2026">
        <ul>
          <li>Hay 3 días de margen al terminar la prueba, y se explica desde cuándo cuentan los plazos al cancelar o al no pagar (apartados 3 y 7).</li>
          <li>Se añaden las reglas del precio de salón fundador y del mes gratis por recomendar (apartado 3).</li>
          <li>Se aclara qué ocurre si el salón factura con otro programa (apartado 4).</li>
          <li>El encargo del tratamiento detalla los datos que se tratan, incluidos los de salud, y los 90 días de las conversaciones del Copiloto (apartado 11).</li>
          <li>Son nuevos los apartados sobre cobros online, inteligencia artificial y acceso de soporte (12, 13 y 14).</li>
        </ul>
      </Section>

      <Section title="1. Aceptación">
        <p>
          Al crear una cuenta o utilizar el servicio SaaS KiraRoom,
          acepta estos Términos del Servicio. Si no está de acuerdo, no
          use el servicio.
        </p>
        <p>
          El servicio lo presta {KIRAROOM_OWNER.name} (NIF{" "}
          {KIRAROOM_OWNER.nif}), con domicilio en {KIRAROOM_OWNER.address}.
          Contacto:{" "}
          <a href={`mailto:${KIRAROOM_OWNER.email}`}>{KIRAROOM_OWNER.email}</a>.
          Más datos en el <a href="/legal/aviso-legal">Aviso legal</a>.
        </p>
      </Section>

      <Section title="2. Descripción del servicio">
        <p>
          KiraRoom es una plataforma SaaS de gestión de citas,
          profesionales, clientes y facturación para negocios de belleza y
          bienestar en España. Según el plan contratado, incluye:
        </p>
        <ul>
          <li>Agenda de citas y gestión de profesionales y servicios.</li>
          <li>Web de reservas, widget para la web del salón y, si el salón lo activa, cobro online de señales y pagos.</li>
          <li>Caja y emisión de facturas con numeración correlativa y facturas rectificativas.</li>
          <li>Recepcionista virtual y asistentes con inteligencia artificial (apartado 13).</li>
          <li>Sincronización opcional con Holded (software contable).</li>
          <li>Recordatorios automáticos por email y, si el salón conecta su número, por WhatsApp.</li>
          <li>Gestión de varios locales.</li>
        </ul>
      </Section>

      <Section title="3. Planes y precios">
        <p>
          El servicio se ofrece bajo suscripción mensual. Los precios
          vigentes están publicados en{" "}
          <a href="https://kiraroom.com/#precios">kiraroom.com/#precios</a> y,
          al iniciar sesión, en <code>/dashboard/billing</code>. Son el
          precio final, sin impuestos añadidos. El precio que se cobra es el
          que ves en el panel antes de pagar.
          Las suscripciones se renuevan automáticamente al final de cada
          período salvo que el cliente cancele.
        </p>
        <p>
          Durante el período de prueba (14 días) están disponibles sin
          coste las funciones del plan Pro, con 500 mensajes de la
          recepcionista IA. Si al terminar no se ha contratado un plan, hay
          3 días de margen en los que todo sigue funcionando igual. Pasado el
          margen, la cuenta pasa a modo de solo lectura (apartado 7).
        </p>
        <p>
          <strong>Salón fundador</strong>: el salón al que KiraRoom concede
          este precio paga por el plan Pro el importe reducido que ve en su
          panel mientras mantenga la suscripción. Vale solo para el plan Pro.
        </p>
        <p>
          <strong>Mes gratis por recomendar</strong>: cuando un salón nuevo se
          da de alta con el enlace de otro y paga su primera factura, los dos
          reciben como saldo una cuota de su propio plan (en Empresa, la de un
          local), que se descuenta de su próxima factura. Quien recomienda
          necesita un plan activo en ese momento y puede ganar hasta 12 meses
          al año. No se aplica entre salones del mismo negocio, y el saldo no
          se cambia por dinero.
        </p>
      </Section>

      <Section title="4. Obligaciones del cliente">
        <p>El cliente se compromete a:</p>
        <ul>
          <li>Proporcionar información veraz y mantenerla actualizada.</li>
          <li>No usar el servicio para actividades ilícitas, fraudulentas o que vulneren derechos de terceros.</li>
          <li>No intentar acceder a datos de otros tenants del sistema.</li>
          <li>Respetar los límites técnicos (rate limiting, almacenamiento) contratados.</li>
          <li>Realizar las obligaciones legales (fiscales, laborales, RGPD) que correspondan a su actividad.</li>
          <li>Tener el consentimiento necesario para guardar datos de salud de sus clientes (por ejemplo, alergias) y para enviarles promociones.</li>
        </ul>
        <p>
          <strong>Facturación</strong>: el salón es quien emite sus facturas y
          responde de ellas. Puede hacerlas con KiraRoom o indicar en Ajustes
          que factura con otro sistema: desde ese momento KiraRoom no emite
          facturas nuevas (sí las rectificativas de las que ya emitió), los recibos de la caja no son facturas y el salón
          tiene que facturar cada venta en su programa. KiraRoom no envía las
          facturas a la AEAT ni a las haciendas forales (Verifactu,
          TicketBAI) mientras ese envío no figure como disponible en los
          ajustes fiscales del salón.
        </p>
      </Section>

      <Section title="5. Obligaciones de KiraRoom">
        <p>KiraRoom se compromete a:</p>
        <ul>
          <li>Mantener el servicio disponible al menos el 99% del tiempo medido mensualmente, salvo mantenimientos programados (con aviso de 48h).</li>
          <li>Realizar una copia de seguridad diaria cifrada de la base de datos, guardada fuera del servidor: las copias diarias se conservan 35 días y la del día 1 de cada mes, 400 días. Se restaura a la copia diaria más reciente.</li>
          <li>Conservar las facturas durante 4 años conforme al Art. 66 RGGI.</li>
          <li>Cumplir las obligaciones del RGPD y la LOPDGDD, incluyendo atender las solicitudes de acceso, rectificación y supresión en plazo de 30 días.</li>
          <li>Notificar al cliente cualquier incidente de seguridad con impacto en sus datos en un plazo máximo de 72 horas.</li>
        </ul>
      </Section>

      <Section title="6. Limitación de responsabilidad">
        <p>
          KiraRoom no será responsable de:
        </p>
        <ul>
          <li>Daños indirectos o lucro cesante derivados de la indisponibilidad del servicio.</li>
          <li>Errores en los datos fiscales si el cliente los facilitó incorrectamente (NIF mal escrito, dirección, etc.).</li>
          <li>Reclamaciones de la AEAT derivadas de una facturación incorrecta por datos erróneos del cliente.</li>
          <li>Cumplimiento de obligaciones legales específicas del sector del cliente que no estén expresamente incluidas en el servicio.</li>
        </ul>
        <p>
          La responsabilidad agregada de KiraRoom queda limitada al
          importe de las tarifas satisfechas por el cliente en los
          últimos <strong>12 meses</strong>.
        </p>
      </Section>

      <Section title="7. Suspensión y terminación">
        <p>
          KiraRoom puede suspender o terminar el servicio en caso de:
        </p>
        <ul>
          <li>Impago que siga pendiente 7 días después del primer cobro fallido: la cuenta pasa a modo de solo lectura.</li>
          <li>Incumplimiento material de estos Términos.</li>
          <li>Actividad fraudulenta o ilegal detectada.</li>
        </ul>
        <p>
          El cliente puede cancelar el servicio en cualquier momento
          desde <code>/dashboard/billing</code>. Si paga una suscripción, lo
          mantiene todo hasta el final del período ya pagado. Los plazos
          siguientes cuentan desde el día en que la cuenta pasa a modo de solo
          lectura: al terminar ese período, al acabar los 3 días de margen de
          la prueba, al cancelar durante la prueba sin haber contratado un
          plan o al suspenderse por impago.
        </p>
        <ul>
          <li>Durante 30 días puedes consultar y exportar tus datos, pero no crear citas ni recibir reservas. Las citas ya dadas siguen en pie: salen sus recordatorios y puedes cancelarlas.</li>
          <li>Después se anonimizan: 30 días más tarde (60 días en total desde que empieza el modo de solo lectura) se borran los datos personales del salón, de su equipo y de sus clientes. Te avisamos por email 7 días antes.</li>
          <li>Lo mismo si borras tu salón desde Ajustes &gt; Seguridad: 30 días para exportar y la anonimización 30 días después. Mientras tanto puedes anular el borrado.</li>
          <li>Las facturas emitidas y sus datos fiscales no se anonimizan: se conservan 4 años, como exige la normativa fiscal.</li>
          <li>Las copias de seguridad pueden conservar datos de ese salón hasta 400 días (las diarias, 35; la del día 1 de cada mes, 400) y solo se usan para recuperar el servicio ante un fallo.</li>
        </ul>
      </Section>

      <Section title="8. Modificaciones del servicio">
        <p>
          KiraRoom puede modificar el servicio previa notificación con
          al menos <strong>30 días</strong> de antelación. Las
          modificaciones que reduzcan funcionalidades sustanciales
          permitirán al cliente cancelar sin penalización durante esos 30
          días.
        </p>
      </Section>

      <Section title="9. Ley aplicable y jurisdicción">
        <p>
          Estos Términos se rigen por la legislación española y europea
          aplicable. Para cualquier controversia, las partes se someten
          a los Juzgados y Tribunales de la ciudad del domicilio del
          cliente, sin perjuicio de los derechos del consumidor ante los
          tribunales de su domicilio.
        </p>
      </Section>

      <Section title="10. Cambios a estos términos">
        <p>
          Cualquier cambio material se notificará por email al propietario
          del salón con al menos <strong>30 días</strong> de antelación y
          se publicará una nueva versión en esta URL.
        </p>
      </Section>

      <Section title="11. Encargo del tratamiento (artículo 28 RGPD)">
        <p>
          De los datos personales de los clientes del salón, el <strong>salón es el
          responsable del tratamiento</strong> y KiraRoom el{" "}
          <strong>encargado del tratamiento</strong>. Al aceptar estos
          Términos, el salón y KiraRoom acuerdan este encargo, con el
          contenido del artículo 28.3 del RGPD:
        </p>
        <ul>
          <li>
            <strong>Objeto y duración</strong>: prestar el servicio contratado
            (agenda, web de reservas, widget, recepcionista virtual, avisos,
            facturación) mientras dure la suscripción y el período de lectura
            posterior.
          </li>
          <li>
            <strong>Personas y datos</strong>: los clientes del salón y quienes
            reservan o escriben por sus canales. De ellos se tratan sus datos
            de contacto e identificación (incluidos el NIF y la fecha de
            nacimiento, si se anotan), sus citas, compras y pagos, sus
            mensajes, sus consentimientos firmados y sus elecciones de avisos y
            promociones. También <strong>datos de salud</strong>, solo si el
            salón los anota o los pide en sus formularios: alergias y
            condiciones médicas que afectan al servicio.
          </li>
          <li>
            <strong>Instrucciones</strong>: KiraRoom trata los datos solo para
            prestar el servicio y siguiendo las instrucciones del salón, que
            son las que da al configurarlo y usarlo. No los usa para fines
            propios ni los vende.
          </li>
          <li>
            <strong>Confidencialidad</strong>: las personas autorizadas por
            KiraRoom para tratar los datos están obligadas a guardar secreto.
          </li>
          <li>
            <strong>Seguridad</strong>: KiraRoom aplica las medidas del
            artículo 32 RGPD descritas en la política de privacidad.
          </li>
          <li>
            <strong>Subencargados</strong>: el salón autoriza a KiraRoom a
            recurrir a estos proveedores:{" "}
            {SUB_PROCESSORS.map((sp) => sp.name).join(", ")}. KiraRoom
            avisará al salón con antelación de cualquier cambio en esta lista,
            para que pueda oponerse, y les impone las mismas obligaciones de
            protección de datos.
          </li>
          <li>
            <strong>Derechos de los interesados</strong>: KiraRoom ayuda al
            salón a atender las solicitudes de acceso, rectificación,
            supresión, oposición, limitación y portabilidad de sus clientes
            (el panel permite exportar y anonimizar los datos de un cliente).
          </li>
          <li>
            <strong>Brechas de seguridad</strong>: KiraRoom avisará al salón
            sin dilación indebida, y en todo caso en 72 horas, de cualquier
            brecha que afecte a sus datos, con la información que necesite
            para notificarla.
          </li>
          <li>
            <strong>Fin del encargo</strong>: al terminar el servicio, el
            salón puede exportar sus datos durante los 30 días de lectura;
            30 días después KiraRoom los anonimiza, salvo los que la ley
            obligue a conservar (las facturas emitidas). Durante el servicio, las conversaciones se
            borran solas cuando llevan un tiempo sin actividad: las de la
            recepcionista virtual, {CONVERSATION_RETENTION_MONTHS} meses; las
            del Copiloto, {COPILOT_CONVERSATION_RETENTION_DAYS} días.
          </li>
          <li>
            <strong>Auditoría</strong>: KiraRoom pondrá a disposición del
            salón la información necesaria para demostrar el cumplimiento de
            estas obligaciones.
          </li>
        </ul>
      </Section>

      <Section title="12. Cobros online a los clientes del salón">
        <p>
          Si el salón conecta su cuenta de Stripe, sus clientes pueden pagar
          una señal o el servicio al reservar. El dinero va directamente a la
          cuenta de Stripe del salón: KiraRoom no lo recibe ni cobra comisión
          por esos pagos. Stripe aplica sus propias condiciones y comisiones.
        </p>
        <p>
          El salón decide qué servicios piden señal y con cuánta antelación se
          puede cancelar, informa de ello a sus clientes y responde de las
          devoluciones y de las reclamaciones por esos pagos.
        </p>
      </Section>

      <Section title="13. Inteligencia artificial">
        <p>
          La recepcionista virtual, el Copiloto y el asistente de Ayuda
          responden con inteligencia artificial y{" "}
          <strong>pueden equivocarse</strong>. El salón debe revisar la
          información importante antes de usarla y mantener al día sus
          servicios, precios y horarios, que es de donde salen las respuestas.
          No sustituyen el consejo médico, legal ni fiscal.
        </p>
        <ul>
          <li>El Copiloto solo crea, cambia o envía algo cuando una persona del salón lo aprueba.</li>
          <li>Cada plan incluye un número de mensajes al mes para la recepcionista virtual, y los asistentes del panel tienen límites de uso diarios y mensuales. Al alcanzarlos dejan de responder con inteligencia artificial hasta que se renuevan; el resto del servicio sigue igual.</li>
          <li>El proveedor de inteligencia artificial figura entre los subencargados del apartado 11.</li>
        </ul>
      </Section>

      <Section title="14. Acceso de soporte al panel">
        <p>
          Para resolver una incidencia, el equipo de soporte de KiraRoom puede
          entrar en el panel del salón. La dirección del salón puede impedirlo
          en cualquier momento en Ajustes &gt; Seguridad.
        </p>
        <ul>
          <li>Cada entrada se avisa por email, queda registrada con su motivo en ese mismo apartado y se cierra sola como máximo a las 2 horas.</li>
          <li>Soporte no puede pagar ni cambiar el plan, tocar los datos fiscales, las contraseñas o los accesos, ni exportar los clientes del salón.</li>
        </ul>
      </Section>
    </main>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section style={{ marginBottom: 24 }}>
      <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>
        {title}
      </h2>
      <div>{children}</div>
    </section>
  );
}
