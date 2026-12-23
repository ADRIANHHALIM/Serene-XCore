use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use xcore_domain::models::{SourceInstanceKey, SourceKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SeriesClassification {
    #[serde(rename = "2D")]
    TwoD,
    #[serde(rename = "3D")]
    ThreeD,
    #[serde(rename = "SR")]
    Sr,
    #[serde(rename = "Non-image")]
    NonImage,
}

impl SeriesClassification {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TwoD => "2D",
            Self::ThreeD => "3D",
            Self::Sr => "SR",
            Self::NonImage => "Non-image",
        }
    }

    pub fn series_type_label(self) -> &'static str {
        match self {
            Self::TwoD => "2D Image",
            Self::ThreeD => "3D Volume",
            Self::Sr => "Structured Report",
            Self::NonImage => "Non-image",
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct PatientMetadata {
    pub name: Option<String>,
    pub patient_id: Option<String>,
    pub birth_date: Option<String>,
    pub sex: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StudyMetadata {
    pub study_instance_uid: Option<String>,
    pub study_date: Option<String>,
    pub study_description: Option<String>,
    pub institution_name: Option<String>,
    pub manufacturer: Option<String>,
    pub patient: PatientMetadata,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstanceInfo {
    pub file_path: PathBuf,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub slice_location: Option<f64>,
    pub image_position_patient: Option<[f64; 3]>,
    pub frame_index: Option<i32>,
    pub image_index: i32,
    pub rows: Option<u32>,
    pub columns: Option<u32>,
    /// Pictures of one series may differ, so scale and device belong to each of them.
    #[serde(default)]
    pub pixel_scale: Option<PixelScale>,
    #[serde(default)]
    pub device: Option<DeviceIdentity>,
    pub source_instance_key: SourceInstanceKey,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoritaVolumeHeader {
    pub file_path: PathBuf,
    pub series_uid: String,
    pub dimensions: [usize; 3],
    pub spacing: [f64; 3],
    pub origin: [f64; 3],
    pub data_offset: usize,
    pub num_slices: usize,
    pub description: String,
    /// Slope and intercept from stored numbers to the values of the machine's DICOM export.
    #[serde(default)]
    pub grey: Option<[f64; 2]>,
    /// The file lies as `morita::STORED_TURN` says, so it can be laid straight.
    #[serde(default)]
    pub turned: bool,
}

/// Where a pixel size in millimetres comes from. A missing source means the size is a
/// placeholder: lengths must then stay in pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpacingSource {
    /// Measured on an object of known size in the picture itself, or by a CT scanner.
    Object,
    /// Corrected for a known or assumed magnification: close, but not measured here.
    Corrected,
    /// Stated at the detector only (ImagerPixelSpacing): real lengths are smaller by an
    /// unknown magnification.
    Detector,
    /// PixelSpacing in a projection image without a word about what it refers to.
    /// PS3.3 10.7.1.3: whether it was corrected can then not be determined.
    Unstated,
}

/// Size of one pixel in millimetres (x, y), never without where it comes from.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PixelScale {
    pub mm: [f64; 2],
    pub source: SpacingSource,
}

/// The machine a picture was made with, as far as the file names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceIdentity {
    pub manufacturer: String,
    pub model: String,
    pub serial: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeriesInfo {
    pub series_uid: String,
    pub series_number: Option<i32>,
    pub series_description: String,
    pub protocol_name: Option<String>,
    pub modality: String,
    pub dental_modality: String,
    pub classification: SeriesClassification,
    pub source_kind: SourceKind,
    pub num_slices: usize,
    pub spacing: [f64; 3],
    #[serde(default)]
    pub spacing_source: Option<SpacingSource>,
    pub origin: [f64; 3],
    /// Patient-space (LPS) unit vectors of the volume's x, y and z index axes, in that
    /// order. `None` when the source does not state orientation; never guessed.
    pub direction: Option<[[f64; 3]; 3]>,
    /// False when neighbouring slices are not evenly spaced, so lengths along z are unreliable.
    pub uniform_slice_spacing: bool,
    pub dimensions: Option<[usize; 3]>,
    pub instances: Vec<InstanceInfo>,
    pub morita_volume: Option<MoritaVolumeHeader>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedStudy {
    pub study_path: PathBuf,
    pub metadata: StudyMetadata,
    pub series: Vec<SeriesInfo>,
}
