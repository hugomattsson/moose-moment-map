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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      cameras: {
        Row: {
          active: boolean | null
          bearing_deg: number | null
          created_at: string
          fov_deg: number | null
          id: string
          ingest_token: string | null
          is_public_location: boolean | null
          lat: number
          lng: number
          name: string
          owner_id: string
          range_m: number | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          bearing_deg?: number | null
          created_at?: string
          fov_deg?: number | null
          id?: string
          ingest_token?: string | null
          is_public_location?: boolean | null
          lat: number
          lng: number
          name: string
          owner_id: string
          range_m?: number | null
        }
        Update: {
          active?: boolean | null
          bearing_deg?: number | null
          created_at?: string
          fov_deg?: number | null
          id?: string
          ingest_token?: string | null
          is_public_location?: boolean | null
          lat?: number
          lng?: number
          name?: string
          owner_id?: string
          range_m?: number | null
        }
        Relationships: []
      }
      historic_observation_tiles: {
        Row: {
          area_key: string
          fetched_at: string
        }
        ComputedFields: never
        Insert: {
          area_key: string
          fetched_at: string
        }
        Update: {
          area_key?: string
          fetched_at?: string
        }
        Relationships: []
      }
      historic_observations: {
        Row: {
          area_key: string
          created_at: string
          fetched_at: string
          id: string
          lat: number
          lng: number
          observed_at: string
          source: string
          source_observation_id: string
          url: string
        }
        ComputedFields: never
        Insert: {
          area_key: string
          created_at?: string
          fetched_at?: string
          id?: string
          lat: number
          lng: number
          observed_at: string
          source: string
          source_observation_id: string
          url: string
        }
        Update: {
          area_key?: string
          created_at?: string
          fetched_at?: string
          id?: string
          lat?: number
          lng?: number
          observed_at?: string
          source?: string
          source_observation_id?: string
          url?: string
        }
        Relationships: []
      }
      report_verification_jobs: {
        Row: {
          created_at: string
          error_code: string | null
          finished_at: string | null
          report_id: string
          started_at: string | null
          state: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_code?: string | null
          finished_at?: string | null
          report_id: string
          started_at?: string | null
          state?: string
          token_hash: string
        }
        Update: {
          created_at?: string
          error_code?: string | null
          finished_at?: string | null
          report_id?: string
          started_at?: string | null
          state?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_verification_jobs_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: true
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          accuracy_m: number | null
          ai_confidence: number | null
          ai_moose_count: number | null
          ai_moose_present: boolean | null
          bearing_deg: number | null
          bearing_source: string
          camera_id: string | null
          confirms_report_id: string | null
          created_at: string
          distance_band: string | null
          id: string
          image_path: string | null
          lat: number
          lng: number
          moose_count: number
          moose_heading_deg: number | null
          observed_at: string
          observer_fov_deg: number | null
          observer_range_m: number | null
          people_visible: boolean | null
          plates_visible: boolean | null
          position_source: string
          reporter_id: string | null
          road_camera_id: string | null
          source: string
          status: string
          subject: string
          trust_score: number
          verification_status: string
          verified_at: string | null
          report_trust: number | null
        }
        ComputedFields: "report_trust"
        Insert: {
          accuracy_m?: number | null
          ai_confidence?: number | null
          ai_moose_count?: number | null
          ai_moose_present?: boolean | null
          bearing_deg?: number | null
          bearing_source?: string
          camera_id?: string | null
          confirms_report_id?: string | null
          created_at?: string
          distance_band?: string | null
          id?: string
          image_path?: string | null
          lat: number
          lng: number
          moose_count?: number
          moose_heading_deg?: number | null
          observed_at?: string
          observer_fov_deg?: number | null
          observer_range_m?: number | null
          people_visible?: boolean | null
          plates_visible?: boolean | null
          position_source?: string
          reporter_id?: string | null
          road_camera_id?: string | null
          source?: string
          status?: string
          subject?: string
          trust_score?: number
          verification_status?: string
          verified_at?: string | null
        }
        Update: {
          accuracy_m?: number | null
          ai_confidence?: number | null
          ai_moose_count?: number | null
          ai_moose_present?: boolean | null
          bearing_deg?: number | null
          bearing_source?: string
          camera_id?: string | null
          confirms_report_id?: string | null
          created_at?: string
          distance_band?: string | null
          id?: string
          image_path?: string | null
          lat?: number
          lng?: number
          moose_count?: number
          moose_heading_deg?: number | null
          observed_at?: string
          observer_fov_deg?: number | null
          observer_range_m?: number | null
          people_visible?: boolean | null
          plates_visible?: boolean | null
          position_source?: string
          reporter_id?: string | null
          road_camera_id?: string | null
          source?: string
          status?: string
          subject?: string
          trust_score?: number
          verification_status?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_camera_id_fkey"
            columns: ["camera_id"]
            isOneToOne: false
            referencedRelation: "cameras"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_confirms_report_id_fkey"
            columns: ["confirms_report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_road_camera_id_fkey"
            columns: ["road_camera_id"]
            isOneToOne: false
            referencedRelation: "road_cameras"
            referencedColumns: ["id"]
          },
        ]
      }
      road_camera_feed_state: {
        Row: {
          fetched_at: string
          id: string
        }
        ComputedFields: never
        Insert: {
          fetched_at: string
          id: string
        }
        Update: {
          fetched_at?: string
          id?: string
        }
        Relationships: []
      }
      road_camera_job_state: {
        Row: {
          id: string
          last_run_at: string | null
          lease_token: string | null
          lease_until: string | null
          pause_reason: string | null
          resume_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          last_run_at?: string | null
          lease_token?: string | null
          lease_until?: string | null
          pause_reason?: string | null
          resume_at?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          id?: string
          last_run_at?: string | null
          lease_token?: string | null
          lease_until?: string | null
          pause_reason?: string | null
          resume_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      road_cameras: {
        Row: {
          active: boolean
          ai_attempt_photo_time: string | null
          bearing_deg: number | null
          created_at: string
          fetched_at: string
          id: string
          image_path: string | null
          image_photo_time: string | null
          last_ai_checked_at: string | null
          last_ai_confidence: number | null
          last_ai_species: string | null
          last_ai_status: string | null
          last_ai_wildlife_present: boolean | null
          last_job_seen_at: string | null
          lat: number
          lng: number
          name: string
          photo_time: string | null
          photo_url: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          ai_attempt_photo_time?: string | null
          bearing_deg?: number | null
          created_at?: string
          fetched_at?: string
          id: string
          image_path?: string | null
          image_photo_time?: string | null
          last_ai_checked_at?: string | null
          last_ai_confidence?: number | null
          last_ai_species?: string | null
          last_ai_status?: string | null
          last_ai_wildlife_present?: boolean | null
          last_job_seen_at?: string | null
          lat: number
          lng: number
          name: string
          photo_time?: string | null
          photo_url?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          ai_attempt_photo_time?: string | null
          bearing_deg?: number | null
          created_at?: string
          fetched_at?: string
          id?: string
          image_path?: string | null
          image_photo_time?: string | null
          last_ai_checked_at?: string | null
          last_ai_confidence?: number | null
          last_ai_species?: string | null
          last_ai_status?: string | null
          last_ai_wildlife_present?: boolean | null
          last_job_seen_at?: string | null
          lat?: number
          lng?: number
          name?: string
          photo_time?: string | null
          photo_url?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_historic_observation_tile: {
        Args: { _area_key: string; _claimed_at: string }
        Returns: boolean
      }
      claim_road_camera_ai_job: {
        Args: { _now: string; _token: string }
        Returns: boolean
      }
      claim_road_camera_feed: { Args: { _now: string }; Returns: boolean }
      has_role: { Args: { _role: string; _user_id: string }; Returns: boolean }
      report_trust: {
        Args: {
          _r: Omit<
            Database["public"]["Tables"]["reports"]["Row"],
            Database["public"]["Tables"]["reports"]["ComputedFields"]
          >
        }
        Returns: number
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
