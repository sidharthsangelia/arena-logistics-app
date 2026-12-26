/** One "Tell our team" request per shipment. Shared by the action and the page. */
export function waybillHelpDedupeKey(shipmentId: string): string {
  return `waybill-help:${shipmentId}`;
}
