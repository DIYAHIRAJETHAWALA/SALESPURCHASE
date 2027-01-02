from datetime import datetime
from sqlalchemy import (
    Column, Integer, String, Float, Boolean, DateTime,
    ForeignKey, Text, Index
)
from sqlalchemy.orm import relationship
from backend.database import Base


class Outlet(Base):
    __tablename__ = "outlets"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    code = Column(String(50), nullable=True, index=True)
    official_name = Column(String(255), unique=True, nullable=False, index=True)
    normalized_name = Column(String(255), nullable=False, index=True)
    city = Column(String(100), nullable=True, index=True)
    state = Column(String(100), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    aliases = relationship("OutletAlias", back_populates="outlet", cascade="all, delete-orphan")
    sales_records = relationship("SalesRecord", back_populates="outlet")
    purchase_records = relationship("PurchaseRecord", back_populates="outlet")


class OutletAlias(Base):
    __tablename__ = "outlet_aliases"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="CASCADE"), nullable=False)
    raw_alias = Column(String(255), nullable=False, index=True)
    normalized_alias = Column(String(255), nullable=False, index=True)
    source_file = Column(String(255), nullable=True)
    is_confirmed = Column(Boolean, default=True, nullable=False)
    confidence = Column(Float, default=1.0)
    created_at = Column(DateTime, default=datetime.utcnow)

    outlet = relationship("Outlet", back_populates="aliases")

    __table_args__ = (
        Index("idx_alias_norm", "normalized_alias"),
    )


class Item(Base):
    __tablename__ = "items"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    code = Column(String(100), nullable=True, index=True)
    name = Column(String(255), unique=True, nullable=False, index=True)
    normalized_name = Column(String(255), nullable=False, index=True)
    category = Column(String(100), nullable=True)
    standard_price = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    sales_records = relationship("SalesRecord", back_populates="item")
    purchase_records = relationship("PurchaseRecord", back_populates="item")


class ImportBatch(Base):
    __tablename__ = "import_batches"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    batch_id = Column(String(64), unique=True, nullable=False, index=True)
    report_type = Column(String(20), nullable=False, index=True)  # 'sales' | 'purchase'
    filename = Column(String(255), nullable=False)
    file_hash = Column(String(64), nullable=False, index=True)
    parser_used = Column(String(100), nullable=True)
    sheet_name = Column(String(100), nullable=True)
    start_date = Column(String(50), nullable=True)
    end_date = Column(String(50), nullable=True)
    total_records = Column(Integer, default=0)
    total_quantity = Column(Float, default=0.0)
    total_amount = Column(Float, default=0.0)
    status = Column(String(50), default="completed")  # 'completed', 'rolled_back'
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    sales_records = relationship("SalesRecord", back_populates="batch", cascade="all, delete-orphan")
    purchase_records = relationship("PurchaseRecord", back_populates="batch", cascade="all, delete-orphan")
    errors = relationship("ImportErrorLog", back_populates="batch", cascade="all, delete-orphan")


class SalesRecord(Base):
    __tablename__ = "sales_records"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    batch_id = Column(Integer, ForeignKey("import_batches.id", ondelete="CASCADE"), nullable=False)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="SET NULL"), nullable=True, index=True)
    raw_outlet_name = Column(String(255), nullable=False)
    item_id = Column(Integer, ForeignKey("items.id", ondelete="SET NULL"), nullable=True, index=True)
    raw_item_name = Column(String(255), nullable=False)
    item_code = Column(String(100), nullable=True)
    quantity = Column(Float, default=0.0, nullable=False)
    unit_price = Column(Float, nullable=True)
    amount = Column(Float, default=0.0, nullable=False)
    transaction_date = Column(String(50), nullable=True, index=True)
    source_row_idx = Column(Integer, nullable=True)
    raw_data_json = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    batch = relationship("ImportBatch", back_populates="sales_records")
    outlet = relationship("Outlet", back_populates="sales_records")
    item = relationship("Item", back_populates="sales_records")


class PurchaseRecord(Base):
    __tablename__ = "purchase_records"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    batch_id = Column(Integer, ForeignKey("import_batches.id", ondelete="CASCADE"), nullable=False)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="SET NULL"), nullable=True, index=True)
    raw_outlet_name = Column(String(255), nullable=False)
    item_id = Column(Integer, ForeignKey("items.id", ondelete="SET NULL"), nullable=True, index=True)
    raw_item_name = Column(String(255), nullable=False)
    item_code = Column(String(100), nullable=True)
    quantity = Column(Float, default=0.0, nullable=False)
    unit_price = Column(Float, nullable=True)
    amount = Column(Float, default=0.0, nullable=False)
    transaction_date = Column(String(50), nullable=True, index=True)
    source_row_idx = Column(Integer, nullable=True)
    raw_data_json = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    batch = relationship("ImportBatch", back_populates="purchase_records")
    outlet = relationship("Outlet", back_populates="purchase_records")
    item = relationship("Item", back_populates="purchase_records")


class ImportErrorLog(Base):
    __tablename__ = "import_errors"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    batch_id = Column(Integer, ForeignKey("import_batches.id", ondelete="CASCADE"), nullable=False)
    row_index = Column(Integer, nullable=True)
    raw_data = Column(Text, nullable=True)
    error_message = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    batch = relationship("ImportBatch", back_populates="errors")


class OutletMappingHistory(Base):
    __tablename__ = "outlet_mapping_history"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    raw_alias = Column(String(255), nullable=False, index=True)
    previous_outlet_id = Column(Integer, nullable=True)
    new_outlet_id = Column(Integer, nullable=False)
    action = Column(String(50), nullable=False)  # 'auto_matched', 'user_confirmed', 'reassigned', 'merged'
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class PersistedDatasetStore(Base):
    __tablename__ = "persisted_dataset_store"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    store_key = Column(String(100), unique=True, nullable=False, index=True)
    payload_json = Column(Text, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


# ---------------------------------------------------------------------------
# Restaurant / Outlet Item, Variant, Recipe, Purchase & Stock Management Tables
# ---------------------------------------------------------------------------

class RmCategory(Base):
    __tablename__ = "rm_categories"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(100), unique=True, nullable=False, index=True)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    food_items = relationship("RmFoodItem", back_populates="category", cascade="all, delete-orphan")


class RmFoodItem(Base):
    __tablename__ = "rm_food_items"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    category_id = Column(Integer, ForeignKey("rm_categories.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(150), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    category = relationship("RmCategory", back_populates="food_items")
    variants = relationship("RmItemVariant", back_populates="food_item", cascade="all, delete-orphan")


class RmItemVariant(Base):
    __tablename__ = "rm_item_variants"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    food_item_id = Column(Integer, ForeignKey("rm_food_items.id", ondelete="CASCADE"), nullable=False, index=True)
    variant_name = Column(String(100), nullable=False)  # e.g., Small, Big, Bigger, Standard
    csv_aliases_json = Column(Text, nullable=True)      # JSON list of CSV item names matching this variant
    sale_price = Column(Float, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    food_item = relationship("RmFoodItem", back_populates="variants")
    recipes = relationship("RmRecipe", back_populates="variant", cascade="all, delete-orphan")
    sales = relationship("RmSale", back_populates="variant", cascade="all, delete-orphan")


class RmRawMaterial(Base):
    __tablename__ = "rm_raw_materials"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(150), unique=True, nullable=False, index=True)
    default_unit = Column(String(30), nullable=False, default="Gram")  # Gram, KG, ML, Litre, Piece
    pack_size = Column(Float, nullable=True)
    pack_unit = Column(String(30), nullable=True)
    default_rate = Column(Float, nullable=True)  # Rate per default_unit or KG/Litre/Piece
    created_at = Column(DateTime, default=datetime.utcnow)


class RmRecipe(Base):
    __tablename__ = "rm_recipes"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    variant_id = Column(Integer, ForeignKey("rm_item_variants.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, default=1, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    notes = Column(String(255), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    variant = relationship("RmItemVariant", back_populates="recipes")
    ingredients = relationship("RmRecipeIngredient", back_populates="recipe", cascade="all, delete-orphan")


class RmRecipeIngredient(Base):
    __tablename__ = "rm_recipe_ingredients"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    recipe_id = Column(Integer, ForeignKey("rm_recipes.id", ondelete="CASCADE"), nullable=False, index=True)
    raw_material_id = Column(Integer, ForeignKey("rm_raw_materials.id", ondelete="CASCADE"), nullable=False, index=True)
    quantity_required = Column(Float, nullable=False)
    unit = Column(String(30), nullable=False)  # Gram, KG, ML, Litre, Piece

    recipe = relationship("RmRecipe", back_populates="ingredients")
    raw_material = relationship("RmRawMaterial")


class RmSupplier(Base):
    __tablename__ = "rm_suppliers"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(150), unique=True, nullable=False, index=True)
    contact = Column(String(100), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class RmPurchase(Base):
    __tablename__ = "rm_purchases"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="CASCADE"), nullable=False, index=True)
    raw_material_id = Column(Integer, ForeignKey("rm_raw_materials.id", ondelete="CASCADE"), nullable=False, index=True)
    supplier_id = Column(Integer, ForeignKey("rm_suppliers.id", ondelete="SET NULL"), nullable=True)
    purchase_date = Column(String(20), nullable=False, index=True)  # YYYY-MM-DD
    quantity = Column(Float, nullable=False)
    unit = Column(String(30), nullable=False)
    rate = Column(Float, nullable=True)
    total_amount = Column(Float, nullable=True)
    notes = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    outlet = relationship("Outlet")
    raw_material = relationship("RmRawMaterial")
    supplier = relationship("RmSupplier")


class RmSale(Base):
    __tablename__ = "rm_sales"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="CASCADE"), nullable=False, index=True)
    variant_id = Column(Integer, ForeignKey("rm_item_variants.id", ondelete="SET NULL"), nullable=True, index=True)
    raw_item_name = Column(String(255), nullable=False)
    sale_date = Column(String(20), nullable=False, index=True)   # YYYY-MM-DD (start date)
    end_date = Column(String(20), nullable=True, index=True)
    quantity = Column(Float, nullable=False, default=0.0)
    amount = Column(Float, nullable=False, default=0.0)
    source_file = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    outlet = relationship("Outlet")
    variant = relationship("RmItemVariant", back_populates="sales")


class RmWastage(Base):
    __tablename__ = "rm_wastage"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="CASCADE"), nullable=False, index=True)
    raw_material_id = Column(Integer, ForeignKey("rm_raw_materials.id", ondelete="CASCADE"), nullable=False, index=True)
    wastage_date = Column(String(20), nullable=False, index=True)
    quantity = Column(Float, nullable=False)
    unit = Column(String(30), nullable=False)
    reason = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    outlet = relationship("Outlet")
    raw_material = relationship("RmRawMaterial")


class RmStockTransaction(Base):
    __tablename__ = "rm_stock_transactions"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    outlet_id = Column(Integer, ForeignKey("outlets.id", ondelete="CASCADE"), nullable=False, index=True)
    raw_material_id = Column(Integer, ForeignKey("rm_raw_materials.id", ondelete="CASCADE"), nullable=False, index=True)
    tx_type = Column(String(30), nullable=False)  # purchase, consumption, wastage, adjustment
    quantity_base = Column(Float, nullable=False)
    base_unit = Column(String(30), nullable=False)
    tx_date = Column(String(20), nullable=False, index=True)
    ref_note = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class FoodItemCatalog(Base):
    __tablename__ = "food_items_catalog"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    name = Column(String(200), unique=True, nullable=False, index=True)
    category = Column(String(100), nullable=False, index=True)
    selling_price = Column(Float, nullable=False, default=0.0)
    description = Column(String(500), nullable=True)
    flavours_json = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    combo_components = relationship("ComboComponent", back_populates="food_item")


class ComboOffer(Base):
    __tablename__ = "combo_offers"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    combo_number = Column(Integer, nullable=False, index=True)
    name = Column(String(255), unique=True, nullable=False, index=True)
    selling_price = Column(Float, nullable=False, default=0.0)
    description = Column(String(500), nullable=True)
    choice_config_json = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    components = relationship("ComboComponent", back_populates="combo", cascade="all, delete-orphan")


class ComboComponent(Base):
    __tablename__ = "combo_components"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    combo_id = Column(Integer, ForeignKey("combo_offers.id", ondelete="CASCADE"), nullable=False, index=True)
    food_item_id = Column(Integer, ForeignKey("food_items_catalog.id", ondelete="SET NULL"), nullable=True, index=True)
    food_item_name = Column(String(200), nullable=False)
    quantity = Column(Float, nullable=False, default=1.0)
    unit = Column(String(50), nullable=False, default="pcs")
    variant_choice = Column(String(150), nullable=True)

    combo = relationship("ComboOffer", back_populates="components")
    food_item = relationship("FoodItemCatalog", back_populates="combo_components")


class ComboSaleEntry(Base):
    __tablename__ = "combo_sales_entries"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    client_id = Column(String(120), nullable=True, index=True)
    outlet_name = Column(String(255), nullable=False, index=True)
    sale_date = Column(String(30), nullable=False, index=True)
    combo_id = Column(Integer, ForeignKey("combo_offers.id", ondelete="SET NULL"), nullable=True, index=True)
    combo_name = Column(String(255), nullable=False)
    quantity = Column(Float, nullable=False, default=1.0)
    unit_price = Column(Float, nullable=False, default=0.0)
    total_amount = Column(Float, nullable=False, default=0.0)
    selected_variants_json = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

