/**
 * DELIPACK TRACKING ADAPTER
 * -----------------------------------------------------------------------------
 * Tracks a Delhivery B2B LR booked through Delipack. The AWB we store for these
 * is the LR number (see the booking adapter).
 *
 *   1. GET /lrn/track?lrnum=… gives the LR's latest status and its waybills.
 *   2. GET /api/v1/packages/json?waybill=<master> gives the full scan history
 *      in Delhivery's own format. Best effort: without it the latest status
 *      still tracks the shipment.
 *
 * The LR lives on whichever of our two accounts booked it, and the stored AWB
 * does not say which, so each configured account is asked in turn. Another
 * account's LR answers "Data not found." (404), which just moves to the next.
 */

import { BaseTrackingAdapter } from "../../core/base.tracking.adapter";
import type {
  CanonicalTrackRequest,
  CanonicalTrackResult,
  TrackingEvent,
} from "../../core/tracking.types";
import { delipackAccounts, delipackConfigurationGap } from "@/lib/delipack/accounts";
import { DelipackApiError, packageTracking, trackLr } from "@/lib/delipack/client";
import { findValue, readMasterWaybill } from "@/lib/delipack/bookingShape";
import {
  delhiveryTimeToIso,
  mapDelhiveryScan,
  mapLrStatus,
  scanDescription,
} from "@/lib/delipack/trackShape";
import type { DelhiveryShipmentData } from "@/lib/delipack/types";

interface DelipackTrackRequest {
  lrn: string;
}

interface DelipackTrackResponse {
  lrn: string;
  lr: unknown;
  masterWaybill: string | null;
  scans: DelhiveryShipmentData | null;
}

export class DelipackTrackingAdapter extends BaseTrackingAdapter<DelipackTrackRequest, DelipackTrackResponse> {
  readonly vendorId = "delipack";
  readonly vendorName = "Delipack";

  protected transformRequest(input: CanonicalTrackRequest): DelipackTrackRequest {
    const lrn = input.awb.trim();
    if (!lrn) throw new Error("Delipack tracking needs an LR number.");
    return { lrn };
  }

  protected async callVendorApi(request: DelipackTrackRequest): Promise<DelipackTrackResponse> {
    const gap = delipackConfigurationGap();
    if (gap) throw new Error(gap);

    let lastError: unknown = null;
    for (const account of delipackAccounts()) {
      let lr: unknown;
      try {
        lr = await trackLr(account.key, request.lrn);
      } catch (err) {
        lastError = err;
        if (err instanceof DelipackApiError && err.status === 404) continue;
        throw err;
      }

      const masterWaybill = readMasterWaybill(lr);
      let scans: DelhiveryShipmentData | null = null;
      if (masterWaybill) {
        try {
          scans = await packageTracking(account.key, [masterWaybill]);
        } catch (err) {
          console.warn(`[delipack] scan history for LR ${request.lrn} unavailable:`, err);
        }
      }
      return { lrn: request.lrn, lr, masterWaybill, scans };
    }

    throw lastError instanceof Error
      ? new Error(`Delipack has no LR ${request.lrn} on any account (${lastError.message}).`)
      : new Error(`Delipack has no LR ${request.lrn}.`);
  }

  protected transformResponse(response: DelipackTrackResponse, awb: string): CanonicalTrackResult {
    const shipment = response.scans?.ShipmentData?.[0]?.Shipment;

    const events: TrackingEvent[] = (shipment?.Scans ?? [])
      .map((s) => s.ScanDetail)
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => ({
        timestamp: delhiveryTimeToIso(d.ScanDateTime ?? d.StatusDateTime),
        status: (d.Scan ?? "").trim() || "Update",
        description: scanDescription(d),
        location: (d.ScannedLocation ?? "").trim(),
        eventType: mapDelhiveryScan(d.ScanType, d.Scan, d.Instructions),
        rawStatusCode: d.StatusCode?.trim() || d.ScanType?.trim() || undefined,
      }));

    // The LR status is the authority on where the consignment is; add it when
    // the scan history does not already say the same.
    const lrStatusRaw = findValue(response.lr, ["status", "lr_status", "current_status"]);
    const lrStatus = mapLrStatus(lrStatusRaw);
    const lrTime = findValue(response.lr, ["status_time", "updated_at", "last_updated", "status_date_time"]);
    const latestScanType = events.length
      ? [...events].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))[0].eventType
      : null;
    if (lrStatusRaw && lrStatus.type !== latestScanType) {
      events.push({
        timestamp: lrTime ? delhiveryTimeToIso(lrTime) : new Date().toISOString(),
        status: lrStatus.label,
        description: "",
        location: findValue(response.lr, ["location", "current_location"]) ?? "",
        eventType: lrStatus.type,
        rawStatusCode: lrStatusRaw,
      });
    }

    events.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));

    return {
      vendorId: this.vendorId,
      vendorName: this.vendorName,
      shipmentInfo: {
        awb: response.lrn || awb,
        reference: shipment?.ReferenceNo?.trim() || undefined,
        carrier: "Delhivery",
        service: "Delhivery",
        destination: shipment?.Destination?.trim() || undefined,
        shipDate: shipment?.PickUpDate ? delhiveryTimeToIso(shipment.PickUpDate) : undefined,
      },
      events,
      latestEvent: events[0] ?? null,
      isDelivered: events.some((e) => e.eventType === "delivered"),
    };
  }
}
