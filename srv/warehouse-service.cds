using { warehouse as db } from '../db/schema';

service WarehouseService @(path: '/warehouse') {

  entity Orders as projection on db.Orders
    actions {
      // Confirma el pedido: a partir de ahí ya no se puede modificar
      action confirm() returns Orders;
    };

  entity OrderItems as projection on db.OrderItems;
}
