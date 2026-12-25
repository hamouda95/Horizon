export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      household_loans:{Row:{id:string;household_id:string;borrower:string;opening_principal_cents:number;opened_on:string|null;notes:string;created_at:string;expected_repayment_on:string|null};Insert:{id?:string;household_id:string;borrower:string;opening_principal_cents?:number;opened_on?:string|null;notes?:string;expected_repayment_on?:string|null};Update:{borrower?:string;notes?:string;opening_principal_cents?:number;opened_on?:string|null;expected_repayment_on?:string|null};Relationships:[]}
      category_budget_rules:{Row:{id:string;revision:number;household_id:string;category_id:string;kind:string;effective_month:string;cadence:string;amount_cents:number;enabled:boolean;created_at:string};Insert:{household_id:string;category_id:string;effective_month:string;cadence:string;amount_cents:number;enabled?:boolean};Update:never;Relationships:[]}
      financial_entry_history:{Row:{id:string;household_id:string;entry_id:string;operation:string;changed_at:string;actor_id:string|null;old_data:Json|null;new_data:Json|null};Insert:never;Update:never;Relationships:[]}

      household_obligation_settlements: {
        Row: { id: string; household_id: string; obligation_id: string; entry_id: string; settled_month: string; created_at: string }
        Insert: { id?: string; household_id: string; obligation_id: string; entry_id: string; settled_month: string; created_at?: string }
        Update: { id?: string; household_id?: string; obligation_id?: string; entry_id?: string; settled_month?: string; created_at?: string }
        Relationships: []
      }

      bank_accounts: {
        Row: {
          account_type: string
          balance_as_of: string | null
          valuation_details: Json | null
          balance_cents: number | null
          created_at: string
          currency: string
          external_account_id: string
          household_id: string
          id: string
          name: string
          owner_user_id: string
          owner_person_id: string | null
          provider: string
          provider_item_id: string | null
          source_name: string | null
          status: string
          updated_at: string
        }
        Insert: {
          account_type: string
          balance_as_of?: string | null
          valuation_details?: Json | null
          balance_cents?: number | null
          created_at?: string
          currency?: string
          external_account_id: string
          household_id: string
          id?: string
          name: string
          owner_user_id: string
          owner_person_id?: string | null
          provider: string
          provider_item_id?: string | null
          source_name?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          account_type?: string
          balance_as_of?: string | null
          valuation_details?: Json | null
          balance_cents?: number | null
          created_at?: string
          currency?: string
          external_account_id?: string
          household_id?: string
          id?: string
          name?: string
          owner_user_id?: string
          owner_person_id?: string | null
          provider?: string
          provider_item_id?: string | null
          source_name?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_accounts_owner_person_id_fkey"
            columns: ["owner_person_id"]
            isOneToOne: false
            referencedRelation: "household_people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_accounts_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_provider_users: {
        Row: {
          created_at: string
          provider: string
          provider_user_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          provider: string
          provider_user_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          provider?: string
          provider_user_id?: string
          user_id?: string
        }
        Relationships: []
      }
      bank_transactions: {
        Row: {
          canonical_key: string
          occurrence_index: number

          amount_cents: number
          bank_account_id: string
          created_at: string
          currency: string
          external_id: string | null
          fingerprint: string
          household_id: string
          id: string
          label: string
          transaction_date: string
          value_date: string | null
          source_metadata: Json
        }
        Insert: {
          amount_cents: number
          bank_account_id: string
          created_at?: string
          currency: string
          external_id?: string | null
          fingerprint: string
          household_id: string
          id?: string
          label: string
          transaction_date: string
          value_date?: string | null
          source_metadata?: Json
        }
        Update: {
          amount_cents?: number
          bank_account_id?: string
          created_at?: string
          currency?: string
          external_id?: string | null
          fingerprint?: string
          household_id?: string
          id?: string
          label?: string
          transaction_date?: string
          value_date?: string | null
          source_metadata?: Json
        }
        Relationships: [
          {
            foreignKeyName: "bank_transactions_account_scope"
            columns: ["bank_account_id", "household_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "bank_transactions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          sort_order: number | null
          active: boolean
          created_at: string
          household_id: string
          id: string
          kind: string
          name: string
        }
        Insert: {
          sort_order?: number | null
          active?: boolean
          created_at?: string
          household_id: string
          id?: string
          kind: string
          name: string
        }
        Update: {
          sort_order?: number | null
          active?: boolean
          created_at?: string
          household_id?: string
          id?: string
          kind?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      entries: {
        Row: {
          account_id:string|null;loan_id:string|null;payment_method:string|null;
          amount_cents: number
          bank_transaction_id: string | null
          category_id: string
          created_at: string
          entry_date: string
          expense_type: string | null
          frequency: string
          household_id: string
          id: string
          income_allocation: string
          kind: string
          label: string
          person_id: string | null
          subcategory_id: string | null
          flow_type: string
          row_version: number
        }
        Insert: {
          account_id?:string|null;loan_id?:string|null;payment_method?:string|null;
          amount_cents: number
          bank_transaction_id?: string | null
          category_id: string
          created_at?: string
          entry_date: string
          expense_type?: string | null
          frequency?: string
          household_id: string
          id?: string
          income_allocation?: string
          kind: string
          label: string
          person_id?: string | null
          subcategory_id?: string | null
          flow_type?: string
        }
        Update: {
          account_id?:string|null;loan_id?:string|null;payment_method?:string|null;
          amount_cents?: number
          bank_transaction_id?: string | null
          category_id?: string
          created_at?: string
          entry_date?: string
          expense_type?: string | null
          frequency?: string
          household_id?: string
          id?: string
          income_allocation?: string
          kind?: string
          label?: string
          person_id?: string | null
          subcategory_id?: string | null
          flow_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "entries_bank_transaction_scope"
            columns: ["bank_transaction_id", "household_id"]
            isOneToOne: false
            referencedRelation: "bank_transactions"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "entries_category_id_household_id_kind_fkey"
            columns: ["category_id", "household_id", "kind"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id", "household_id", "kind"]
          },
          {
            foreignKeyName: "entries_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "entries_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "household_people"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "entry_subcategory_fk"
            columns: ["subcategory_id", "category_id", "household_id", "kind"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id", "category_id", "household_id", "kind"]
          },
        ]
      }
      household_budget_lines: {
        Row: {
          amount_cents: number
          cadence: string
          category_id: string
          created_at: string
          end_month: number
          household_id: string
          id: string
          label: string
          note: string
          origin: string
          start_month: number
          subcategory_id: string | null
          target_cents: number | null
          year: number
        }
        Insert: {
          amount_cents: number
          cadence: string
          category_id: string
          created_at?: string
          end_month?: number
          household_id: string
          id?: string
          label: string
          note?: string
          origin?: string
          start_month?: number
          subcategory_id?: string | null
          target_cents?: number | null
          year: number
        }
        Update: {
          amount_cents?: number
          cadence?: string
          category_id?: string
          created_at?: string
          end_month?: number
          household_id?: string
          id?: string
          label?: string
          note?: string
          origin?: string
          start_month?: number
          subcategory_id?: string | null
          target_cents?: number | null
          year?: number
        }
        Relationships: []
      }
      household_forecast_items: {
        Row: {
          amount_cents: number
          cadence: string
          between_members: boolean
          category_id: string | null
          created_at: string
          end_month: string | null
          household_id: string
          id: string
          kind: string
          label: string
          match_key: string | null
          person_id: string | null
          start_month: string
          status: string
        }
        Insert: {
          amount_cents: number
          between_members?: boolean
          cadence?: string
          category_id?: string | null
          created_at?: string
          end_month?: string | null
          household_id: string
          id?: string
          kind: string
          label: string
          match_key?: string | null
          person_id?: string | null
          start_month: string
          status?: string
        }
        Update: {
          amount_cents?: number
          between_members?: boolean
          cadence?: string
          category_id?: string | null
          created_at?: string
          end_month?: string | null
          household_id?: string
          id?: string
          kind?: string
          label?: string
          match_key?: string | null
          person_id?: string | null
          start_month?: string
          status?: string
        }
        Relationships: []
      }
      household_projections: {
        Row: { household_id: string; parameters: Json; updated_at: string }
        Insert: { household_id: string; parameters: Json; updated_at?: string }
        Update: { household_id?: string; parameters?: Json; updated_at?: string }
        Relationships: []
      }
      household_documents: {
        Row: {
          created_at: string
          document_type: string
          file_name: string
          file_size_bytes: number
          household_id: string
          id: string
          mime_type: string
          note: string | null
          storage_path: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string
          document_type: string
          file_name: string
          file_size_bytes: number
          household_id: string
          id?: string
          mime_type: string
          note?: string | null
          storage_path: string
          uploaded_by: string
        }
        Update: {
          created_at?: string
          document_type?: string
          file_name?: string
          file_size_bytes?: number
          household_id?: string
          id?: string
          mime_type?: string
          note?: string | null
          storage_path?: string
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_documents_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_invites: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          created_by: string
          expires_at: string
          household_id: string
          id: string
          invited_email: string | null
          token_hash: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          created_by: string
          expires_at: string
          household_id: string
          id?: string
          invited_email?: string | null
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          created_by?: string
          expires_at?: string
          household_id?: string
          id?: string
          invited_email?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_invites_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_members: {
        Row: {
          household_id: string
          joined_at: string
          role: string
          user_id: string
        }
        Insert: {
          household_id: string
          joined_at?: string
          role?: string
          user_id: string
        }
        Update: {
          household_id?: string
          joined_at?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_merchant_rules: {
        Row: {
          amount_cents: number | null
          category_id: string
          created_at: string
          created_by: string | null
          household_id: string
          id: string
          income_allocation: string | null
          kind: string
          flow_type: string | null
          merchant_key: string
          merchant_label: string
          sample_count: number
          subcategory_id: string | null
          updated_at: string
        }
        Insert: {
          amount_cents?: number | null
          category_id: string
          created_at?: string
          created_by?: string | null
          household_id: string
          id?: string
          income_allocation?: string | null
          kind: string
          flow_type?: string | null
          merchant_key: string
          merchant_label: string
          sample_count?: number
          subcategory_id?: string | null
          updated_at?: string
        }
        Update: {
          amount_cents?: number | null
          category_id?: string
          created_at?: string
          created_by?: string | null
          household_id?: string
          id?: string
          income_allocation?: string | null
          kind?: string
          flow_type?: string | null
          merchant_key?: string
          merchant_label?: string
          sample_count?: number
          subcategory_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_merchant_rules_category_scope_fkey"
            columns: ["category_id", "household_id", "kind"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id", "household_id", "kind"]
          },
          {
            foreignKeyName: "household_merchant_rules_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_merchant_rules_subcategory_scope_fkey"
            columns: ["subcategory_id", "category_id", "household_id", "kind"]
            isOneToOne: false
            referencedRelation: "subcategories"
            referencedColumns: ["id", "category_id", "household_id", "kind"]
          },
        ]
      }
      household_people: {
        Row: {
          active: boolean
          created_at: string
          household_id: string
          id: string
          is_primary: boolean
          name: string
          relationship: string
          sort_order: number
        }
        Insert: {
          active?: boolean
          created_at?: string
          household_id: string
          id?: string
          is_primary?: boolean
          name: string
          relationship?: string
          sort_order?: number
        }
        Update: {
          active?: boolean
          created_at?: string
          household_id?: string
          id?: string
          is_primary?: boolean
          name?: string
          relationship?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "household_people_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_obligations: {
        Row: {
          active: boolean
          amount_cents: number
          category_id: string | null
          created_at: string
          due_day: number
          due_month: number | null
          frequency: string
          household_id: string
          id: string
          note: string | null
          title: string
        }
        Insert: {
          active?: boolean
          amount_cents: number
          category_id?: string | null
          created_at?: string
          due_day: number
          due_month?: number | null
          frequency: string
          household_id: string
          id?: string
          note?: string | null
          title: string
        }
        Update: {
          active?: boolean
          amount_cents?: number
          category_id?: string | null
          created_at?: string
          due_day?: number
          due_month?: number | null
          frequency?: string
          household_id?: string
          id?: string
          note?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_obligations_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_obligations_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_savings_goals: {
        Row: {
          created_at: string
          household_id: string
          id: string
          target_cents: number
          target_date: string | null
          title: string
        }
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          target_cents: number
          target_date?: string | null
          title: string
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          target_cents?: number
          target_date?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_savings_goals_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      households: {
        Row: {
          created_at: string
          currency: string
          id: string
          name: string
          owner_id: string
          savings_rate_bps: number | null
        }
        Insert: {
          created_at?: string
          currency?: string
          id?: string
          name: string
          owner_id: string
          savings_rate_bps?: number | null
        }
        Update: {
          created_at?: string
          currency?: string
          id?: string
          name?: string
          owner_id?: string
          savings_rate_bps?: number | null
        }
        Relationships: []
      }
      monthly_budgets: {
        Row: {
          expense_cents: number
          household_id: string
          id: string
          income_cents: number
          month: string
        }
        Insert: {
          expense_cents?: number
          household_id: string
          id?: string
          income_cents?: number
          month: string
        }
        Update: {
          expense_cents?: number
          household_id?: string
          id?: string
          income_cents?: number
          month?: string
        }
        Relationships: [
          {
            foreignKeyName: "monthly_budgets_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      monthly_category_budgets: {
        Row: {
          amount_cents: number
          category_id: string
          created_at: string
          household_id: string
          id: string
          month: string
        }
        Insert: {
          amount_cents: number
          category_id: string
          created_at?: string
          household_id: string
          id?: string
          month: string
        }
        Update: {
          amount_cents?: number
          category_id?: string
          created_at?: string
          household_id?: string
          id?: string
          month?: string
        }
        Relationships: [
          {
            foreignKeyName: "monthly_category_budgets_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "monthly_category_budgets_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      savings_movements: {
        Row: {
          amount_cents: number
          created_at: string
          goal_id: string | null
          household_id: string
          id: string
          movement_date: string
          movement_type: string
          note: string | null
        }
        Insert: {
          amount_cents: number
          created_at?: string
          goal_id?: string | null
          household_id: string
          id?: string
          movement_date: string
          movement_type: string
          note?: string | null
        }
        Update: {
          amount_cents?: number
          created_at?: string
          goal_id?: string | null
          household_id?: string
          id?: string
          movement_date?: string
          movement_type?: string
          note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "savings_movements_goal_id_fkey"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "household_savings_goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "savings_movements_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      subcategories: {
        Row: {
          sort_order: number | null
          active: boolean
          category_id: string
          household_id: string
          id: string
          kind: string
          name: string
        }
        Insert: {
          sort_order?: number | null
          active?: boolean
          category_id: string
          household_id: string
          id?: string
          kind: string
          name: string
        }
        Update: {
          sort_order?: number | null
          active?: boolean
          category_id?: string
          household_id?: string
          id?: string
          kind?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "subcategories_category_id_household_id_kind_fkey"
            columns: ["category_id", "household_id", "kind"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id", "household_id", "kind"]
          },
        ]
      }
    }
    Views: {
      financial_accounts:{Row:Database['public']['Tables']['bank_accounts']['Row'] & {effective_balance_cents:number|null};Relationships:[]}
    }
    Functions: {
      reconcile_internal_bank_transfers:{Args:{p_household_id:string};Returns:number}

      create_household_loan:{Args:{p_household_id:string;p_borrower:string;p_opening_cents:number;p_opened_on:string|null;p_notes:string;p_existing_entry_id?:string|null;p_account_id?:string|null;p_payment_method?:string|null};Returns:string}
      delete_household_loan:{Args:{p_household_id:string;p_loan_id:string;p_with_operations?:boolean};Returns:number}
      set_household_currency:{Args:{p_household_id:string;p_currency:string;p_relabel?:boolean};Returns:string}
      configure_category_budgets:{Args:{p_household_id:string;p_effective_month:string;p_rules:Json;p_replace_override?:boolean};Returns:number}

      bank_duplicate_count: {Args:{p_household_id:string};Returns:number};
      ensure_classification_reference: { Args: { p_household_id: string; p_definitions: Json }; Returns: Json }
      resolve_bank_duplicates: { Args: { p_household_id: string; p_keep_ids: string[] }; Returns: number }
      resolve_bank_shifted_duplicates: { Args: { p_household_id: string; p_keep_ids: string[]; p_remove_ids: string[] }; Returns: number }

      configure_household_with_accounts: { Args: { p_household_id: string | null; p_name: string; p_income_types: Json; p_expense_types: Json; p_people: Json; p_accounts: Json; p_budget: Json }; Returns: string }
      delete_manual_accounts: { Args: { p_household_id: string; p_account_ids: string[] }; Returns: Json }
      bulk_manage_entries: { Args: { p_household_id: string; p_entry_ids: string[]; p_action: string; p_value?: string | null }; Returns: number }

      merge_import_accounts: { Args: { p_source_id: string; p_target_id: string }; Returns: Json }
      confirm_manual_entry: {
        Args: { p_household_id: string; p_imported_id: string; p_manual_id: string }
        Returns: string
      }
      configure_household: {
        Args: { p_household_id: string | null; p_name: string; p_income_types: Json; p_expense_types: Json; p_people: Json }
        Returns: string
      }
      accept_household_invite: {
        Args: { p_token: string }
        Returns: {
          household_id: string
          household_name: string
        }[]
      }
      create_household_invite: {
        Args: { p_household_id: string; p_invited_email?: string }
        Returns: {
          expires_at: string
          invite_id: string
          invite_token: string
        }[]
      }
      import_bank_transactions: {
        Args: { p_bank_account_id: string; p_transactions: Json }
        Returns: Json
      }
      delete_bank_data: {
        Args: { p_household_id: string; p_month?: string | null; p_scope?: string; p_bank_account_id?: string | null }
        Returns: Json
      }
      delete_imported_bank_transaction: {
        Args: { p_bank_transaction_id: string }
        Returns: undefined
      }
      list_household_members: {
        Args: { p_household_id: string }
        Returns: {
          email: string
          joined_at: string
          role: string
          user_id: string
        }[]
      }
      leave_household: { Args: { p_household_id: string }; Returns: undefined }
      merge_categories: { Args: { p_household_id: string; p_source_id: string; p_target_id: string; p_subcategories?: Json }; Returns: number }
      merge_subcategories: { Args: { p_household_id: string; p_source_id: string; p_target_id: string }; Returns: number }
      replace_loan_entry: { Args: { p_household_id: string; p_manual_id: string; p_real_id: string; p_loan_id: string; p_payment_method: string; p_category_id?: string | null }; Returns: undefined }
      remove_household_member: {
        Args: { p_household_id: string; p_user_id: string }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
