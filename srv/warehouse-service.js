const cds = require('@sap/cds');

// Reglas de envío
const SHIPPING = {
  basePerOrder: 5,          // coste fijo por pedido
  perUnit: 0.5,             // coste por unidad
  multiplier: { S: 1, E: 1.5, U: 2.5 },
  freeFrom: 500             // envío gratis en pedidos estándar desde este importe
};

const round2 = (n) => Math.round(n * 100) / 100;

module.exports = class WarehouseService extends cds.ApplicationService {
  init() {
    const { Orders, OrderItems } = this.entities;

    // ---------- Validaciones ----------

    const checkItem = (req, item, path = '') => {
      if (item.quantity !== undefined && !(Number.isInteger(item.quantity) && item.quantity > 0))
        req.error(400, 'La cantidad debe ser un entero mayor que 0', `${path}quantity`);
      if (item.unitPrice !== undefined && Number(item.unitPrice) < 0)
        req.error(400, 'El precio unitario no puede ser negativo', `${path}unitPrice`);
    };

    // Creación profunda de pedidos con sus posiciones
    this.before('CREATE', Orders, (req) => {
      (req.data.items || []).forEach((item, i) => checkItem(req, item, `items[${i}]/`));
    });

    // Posiciones creadas o modificadas por separado
    this.before(['CREATE', 'UPDATE'], OrderItems, async (req) => {
      checkItem(req, req.data);
      const orderID = req.data.order_ID
        ?? (await SELECT.one.from(OrderItems, req.data.ID).columns('order_ID'))?.order_ID;
      if (orderID) await rejectIfConfirmed(req, orderID);
    });

    this.before('DELETE', OrderItems, async (req) => {
      const item = await SELECT.one.from(OrderItems, req.data.ID).columns('order_ID');
      if (item) await rejectIfConfirmed(req, item.order_ID);
    });

    // Un pedido confirmado no se puede modificar ni borrar
    this.before(['UPDATE', 'DELETE'], Orders, async (req) => {
      await rejectIfConfirmed(req, req.data.ID);
    });

    const rejectIfConfirmed = async (req, orderID) => {
      const order = await SELECT.one.from(Orders, orderID).columns('status');
      if (order?.status === 'C') req.reject(409, 'El pedido ya está confirmado y no se puede modificar');
    };

    // ---------- Campos calculados ----------

    this.after('READ', Orders, async (results) => {
      const orders = (Array.isArray(results) ? results : [results]).filter(Boolean);
      if (!orders.length) return;

      // Pedidos que no traen sus posiciones ($expand): se leen todas en UNA consulta
      const missing = orders.filter((o) => !Array.isArray(o.items)).map((o) => o.ID);
      const itemsByOrder = {};
      if (missing.length) {
        const rows = await SELECT.from(OrderItems)
          .columns('order_ID', 'quantity', 'unitPrice')
          .where({ order_ID: { in: missing } });
        for (const r of rows) (itemsByOrder[r.order_ID] ??= []).push(r);
      }

      // Si la petición usa $select sin 'priority', se lee aparte (hace falta para el envío)
      const noPriority = orders.filter((o) => o.priority === undefined).map((o) => o.ID);
      const priorityByOrder = {};
      if (noPriority.length) {
        const rows = await SELECT.from(Orders).columns('ID', 'priority').where({ ID: { in: noPriority } });
        for (const r of rows) priorityByOrder[r.ID] = r.priority;
      }

      for (const o of orders) {
        const items = Array.isArray(o.items) ? o.items : itemsByOrder[o.ID] || [];
        // Number(): en HANA los Decimal pueden llegar como texto
        const units = items.reduce((s, i) => s + Number(i.quantity || 0), 0);
        const total = items.reduce((s, i) => s + Number(i.quantity || 0) * Number(i.unitPrice || 0), 0);

        const priority = o.priority ?? priorityByOrder[o.ID];
        let shipping = 0;
        if (items.length) {
          shipping = (SHIPPING.basePerOrder + units * SHIPPING.perUnit) * (SHIPPING.multiplier[priority] ?? 1);
          if (priority === 'S' && total >= SHIPPING.freeFrom) shipping = 0;
        }

        o.itemCount = items.length;
        o.totalAmount = round2(total);
        o.shippingCost = round2(shipping);
      }
    });

    // ---------- Acción confirm ----------

    this.on('confirm', Orders, async (req) => {
      const key = req.params[0];
      const ID = typeof key === 'object' ? key.ID : key;

      const order = await SELECT.one.from(Orders, ID).columns('status');
      if (!order) return req.reject(404, 'Pedido no encontrado');
      if (order.status === 'C') return req.reject(409, 'El pedido ya estaba confirmado');

      const { count } = await SELECT.one.from(OrderItems).columns('count(*) as count').where({ order_ID: ID });
      if (!count) return req.reject(400, 'No se puede confirmar un pedido sin posiciones');

      await UPDATE(Orders, ID).with({ status: 'C' });
      // Se lee a través del servicio para que se calculen los campos virtuales
      return this.run(SELECT.one.from(Orders, ID));
    });

    return super.init();
  }
};
