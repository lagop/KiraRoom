import { XMLParser } from "fast-xml-parser";
import type { TransportReply } from "./transport";
import { NS } from "./xml";

/**
 * A stand-in for the AEAT, to rehearse the trial without a certificate: it
 * answers in the shape of RespuestaSuministro.xsd, refuses a recipient named
 * CLIENTE INVENTADO and recognises an invoice it already has. It checks
 * nothing else: passing here says nothing about the real one.
 */
export class AeatSimulator {
  private readonly registered = new Set<string>();
  readonly bodies: string[] = [];

  post = async (_url: string, body: string): Promise<TransportReply> => {
    this.bodies.push(body);
    const parsed = new XMLParser({ removeNSPrefix: true, parseTagValue: false, isArray: (n) => n === "RegistroFactura" }).parse(body);
    const message = parsed.Envelope.Body.RegFactuSistemaFacturacion;
    const states: string[] = [];
    const lines = message.RegistroFactura.map((r: any) => {
      const alta = r.RegistroAlta;
      const id = alta
        ? { nif: alta.IDFactura.IDEmisorFactura, num: alta.IDFactura.NumSerieFactura, fecha: alta.IDFactura.FechaExpedicionFactura }
        : {
            nif: r.RegistroAnulacion.IDFactura.IDEmisorFacturaAnulada,
            num: r.RegistroAnulacion.IDFactura.NumSerieFacturaAnulada,
            fecha: r.RegistroAnulacion.IDFactura.FechaExpedicionFacturaAnulada,
          };
      let error = "";
      if (alta && /CLIENTE INVENTADO/.test(alta.Destinatarios?.IDDestinatario?.NombreRazon ?? "")) {
        error = this.error(9001, "Simulado: el NIF no está identificado");
      } else if (alta && alta.Subsanacion !== "S" && this.registered.has(id.num)) {
        error =
          this.error(3000, "Simulado: registro de facturación duplicado") +
          `<tikR:RegistroDuplicado><tik:IdPeticionRegistroDuplicado>1</tik:IdPeticionRegistroDuplicado><tik:EstadoRegistroDuplicado>Correcta</tik:EstadoRegistroDuplicado></tikR:RegistroDuplicado>`;
      } else {
        this.registered.add(id.num);
      }
      states.push(error ? "Incorrecto" : "Correcto");
      return (
        `<tikR:RespuestaLinea><tikR:IDFactura><tik:IDEmisorFactura>${id.nif}</tik:IDEmisorFactura><tik:NumSerieFactura>${id.num}</tik:NumSerieFactura><tik:FechaExpedicionFactura>${id.fecha}</tik:FechaExpedicionFactura></tikR:IDFactura>` +
        `<tikR:Operacion><tik:TipoOperacion>${alta ? "Alta" : "Anulacion"}</tik:TipoOperacion></tikR:Operacion>` +
        `<tikR:RefExterna>${(alta ?? r.RegistroAnulacion).RefExterna}</tikR:RefExterna>` +
        `<tikR:EstadoRegistro>${error ? "Incorrecto" : "Correcto"}</tikR:EstadoRegistro>${error}</tikR:RespuestaLinea>`
      );
    });
    const estado = states.every((s) => s === "Correcto") ? "Correcto" : states.every((s) => s === "Incorrecto") ? "Incorrecto" : "ParcialmenteCorrecto";
    return {
      status: 200,
      body:
        `<env:Envelope xmlns:env="${NS.soapenv}"><env:Body>` +
        `<tikR:RespuestaRegFactuSistemaFacturacion xmlns:tikR="${NS.sum1.replace("SuministroInformacion.xsd", "RespuestaSuministro.xsd")}" xmlns:tik="${NS.sum1}">` +
        `<tikR:CSV>A-SIMULADO</tikR:CSV><tikR:TiempoEsperaEnvio>60</tikR:TiempoEsperaEnvio><tikR:EstadoEnvio>${estado}</tikR:EstadoEnvio>${lines.join("")}` +
        `</tikR:RespuestaRegFactuSistemaFacturacion></env:Body></env:Envelope>`,
    };
  };

  checkQr = async (url: string): Promise<string> => {
    const query = new URL(url).searchParams;
    const found = this.registered.has(query.get("numserie") ?? "") && query.get("importe") !== "1.00";
    return JSON.stringify({ status: "OK", mensaje: found ? "Encontrada" : "No encontrada" });
  };

  private error(code: number, description: string): string {
    return `<tikR:CodigoErrorRegistro>${code}</tikR:CodigoErrorRegistro><tikR:DescripcionErrorRegistro>${description}</tikR:DescripcionErrorRegistro>`;
  }
}
