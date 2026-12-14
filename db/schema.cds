namespace warehouse;

using { cuid, managed } from '@sap/cds/common';

type Priority : String(1) enum {
  Standard = 'S';
  Express  = 'E';
  Urgent   = 'U';
}

type OrderStatus : String(1) enum {
  Open      = 'O';
  Confirmed = 'C';
}

entity Orders : cuid, managed {
  customer             : String(100);
  priority             : Priority default 'S';
  status               : OrderStatus default 'O';
  items                : Composition of many OrderItems
                           on items.order = $self;
  // Calculados en cada lectura, no se guardan en la base de datos
  virtual itemCount    : Integer;
  virtual totalAmount  : Decimal(12, 2);
  virtual shippingCost : Decimal(12, 2);
}

entity OrderItems : cuid {
  order     : Association to Orders;
  product   : String(100);
  quantity  : Integer;
  unitPrice : Decimal(10, 2);
}
