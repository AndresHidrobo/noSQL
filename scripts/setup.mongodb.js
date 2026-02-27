// ============================================================
// Crudzaso Delivery Ops (CDO) - MongoDB Setup Script
// scripts/setup.mongodb.js
//
// Usage:
//   mongosh "mongodb://localhost:27017/cdo" setup.mongodb.js
// ============================================================

// 1. Select / create database
const db = db.getSiblingDB("cdo");

print("=== CDO Setup Script ===");
print("Database: " + db.getName());

// ============================================================
// 2. Drop existing collections (clean slate)
// ============================================================
const collections = ["customers", "sellers", "categories", "products", "orders"];
collections.forEach(col => {
  if (db.getCollectionNames().includes(col)) {
    db[col].drop();
    print("Dropped collection: " + col);
  }
});

// ============================================================
// 3. Create collections with JSON Schema validators
// ============================================================

db.createCollection("customers", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["name", "email", "created_at", "is_active"],
      properties: {
        name:       { bsonType: "string" },
        email:      { bsonType: "string" },
        is_active:  { bsonType: "bool" },
        created_at: { bsonType: "date" }
      }
    }
  }
});
print("Created collection: customers");

db.createCollection("sellers", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["name", "email", "is_active"],
      properties: {
        name:      { bsonType: "string" },
        email:     { bsonType: "string" },
        rating:    { bsonType: "double", minimum: 0, maximum: 5 },
        is_active: { bsonType: "bool" }
      }
    }
  }
});
print("Created collection: sellers");

db.createCollection("categories", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["name", "slug"],
      properties: {
        name: { bsonType: "string" },
        slug: { bsonType: "string" }
      }
    }
  }
});
print("Created collection: categories");

db.createCollection("products", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["name", "price", "seller_id", "category_id", "is_active"],
      properties: {
        name:        { bsonType: "string" },
        price:       { bsonType: "number", minimum: 0 },
        seller_id:   { bsonType: "objectId" },
        category_id: { bsonType: "objectId" },
        is_active:   { bsonType: "bool" }
      }
    }
  }
});
print("Created collection: products");

db.createCollection("orders", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["customer_id", "status", "items", "total_amount", "created_at"],
      properties: {
        customer_id:   { bsonType: "objectId" },
        status: {
          bsonType: "string",
          enum: ["CREATED", "PAID", "IN_PROGRESS", "DELIVERED", "CANCELED", "REFUNDED"]
        },
        total_amount:  { bsonType: "number", minimum: 0 },
        items: {
          bsonType: "array",
          minItems: 1,
          items: {
            bsonType: "object",
            required: ["product_id", "quantity", "unit_price"],
            properties: {
              product_id: { bsonType: "objectId" },
              quantity:   { bsonType: "int",    minimum: 1 },
              unit_price: { bsonType: "number", minimum: 0 }
            }
          }
        }
      }
    }
  }
});
print("Created collection: orders");

// ============================================================
// 4. Create Indexes
// ============================================================

// Index 1: orders by customer + date
// Optimiza: pedidos de un customer por rango de fecha
db.orders.createIndex(
  { customer_id: 1, created_at: -1 },
  { name: "idx_orders_customer_date" }
);
print("Created index: idx_orders_customer_date");

// Index 2: orders by status + fulfillment status
// Optimiza: pedidos con estado PAID y fulfillment PENDING
db.orders.createIndex(
  { status: 1, "fulfillment.status": 1 },
  { name: "idx_orders_status_fulfillment" }
);
print("Created index: idx_orders_status_fulfillment");

// Index 3: products by seller + is_active + price
// Optimiza: productos activos por seller, ordenados por precio
db.products.createIndex(
  { seller_id: 1, is_active: 1, price: 1 },
  { name: "idx_products_seller_active_price" }
);
print("Created index: idx_products_seller_active_price");

// Index 4: products by category + is_active + price
// Optimiza: productos activos por categoría, ordenados por precio
db.products.createIndex(
  { category_id: 1, is_active: 1, price: 1 },
  { name: "idx_products_category_active_price" }
);
print("Created index: idx_products_category_active_price");

// Index 5: Text index on products.name + description
// Optimiza: búsqueda por nombre o descripción
db.products.createIndex(
  { name: "text", description: "text" },
  { name: "idx_products_text_search" }
);
print("Created index: idx_products_text_search");

// ============================================================
// 5. Verification queries
// ============================================================
print("\n=== Verification ===");
print("Collections: " + db.getCollectionNames().join(", "));
print("Indexes on orders: " + db.orders.getIndexes().map(i => i.name).join(", "));
print("Indexes on products: " + db.products.getIndexes().map(i => i.name).join(", "));

print("\n=== Setup complete. Now import data files: ===");
print("mongoimport --db cdo --collection customers  --file data/customers.json  --jsonArray");
print("mongoimport --db cdo --collection sellers    --file data/sellers.json    --jsonArray");
print("mongoimport --db cdo --collection categories --file data/categories.json --jsonArray");
print("mongoimport --db cdo --collection products   --file data/products.json   --jsonArray");
print("mongoimport --db cdo --collection orders     --file data/orders.json     --jsonArray");
