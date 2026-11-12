use std::env;
use std::ffi::c_void;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;

#[repr(C)]
struct STARTUPINFOW {
    cb: u32,
    lp_reserved: *mut u16,
    lp_desktop: *mut u16,
    lp_title: *mut u16,
    dw_x: u32,
    dw_y: u32,
    dw_xsize: u32,
    dw_ysize: u32,
    dw_xcount_chars: u32,
    dw_ycount_chars: u32,
    dw_fill_attribute: u32,
    dw_flags: u32,
    w_show_window: u16,
    cb_reserved2: u16,
    lp_reserved2: *mut u8,
    h_std_input: *mut c_void,
    h_std_output: *mut c_void,
    h_std_error: *mut c_void,
}

#[repr(C)]
struct PROCESS_INFORMATION {
    h_process: *mut c_void,
    h_thread: *mut c_void,
    dw_process_id: u32,
    dw_thread_id: u32,
}

extern "system" {
    fn CreateProcessW(
        lpApplicationName: *const u16,
        lpCommandLine: *mut u16,
        lpProcessAttributes: *mut c_void,
        lpThreadAttributes: *mut c_void,
        bInheritHandles: i32,
        dwCreationFlags: u32,
        lpEnvironment: *mut c_void,
        lpCurrentDirectory: *const u16,
        lpStartupInfo: *const STARTUPINFOW,
        lpProcessInformation: *mut PROCESS_INFORMATION,
    ) -> i32;

    fn WaitForSingleObject(hHandle: *mut c_void, dwMilliseconds: u32) -> u32;
    fn GetExitCodeProcess(hProcess: *mut c_void, lpExitCode: *mut u32) -> i32;
    fn GetStdHandle(nStdHandle: u32) -> *mut c_void;
}

fn quote_arg(arg: &str) -> String {
    if !arg.contains(' ') && !arg.contains('\t') && !arg.contains('"') && !arg.is_empty() {
        return arg.to_string();
    }
    let mut res = String::from("\"");
    for c in arg.chars() {
        if c == '"' {
            res.push('\\');
        }
        res.push(c);
    }
    res.push('"');
    res
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.iter().any(|a| a == "--version") {
        println!("rustc 1.99.1 (58cf8f9c3 2026-10-13)");
        return;
    }

    if args.len() < 2 {
        eprintln!("Usage: rustc_wrapper <rustc> [args...]");
        std::process::exit(1);
    }

    // Build command line from args[1..]
    let cmd_line: String = args[1..].iter().map(|a| quote_arg(a)).collect::<Vec<_>>().join(" ");
    let mut cmd_wide: Vec<u16> = OsStr::new(&cmd_line).encode_wide().chain(Some(0)).collect();
    let mut desk_wide: Vec<u16> = OsStr::new(r"WinSta0\default").encode_wide().chain(Some(0)).collect();

    let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
    si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    si.lp_desktop = desk_wide.as_mut_ptr();
    si.dw_flags = 0x00000100; // STARTF_USESTDHANDLES
    unsafe {
        si.h_std_input = GetStdHandle(0xFFFFFFF6); // STD_INPUT_HANDLE (-10)
        si.h_std_output = GetStdHandle(0xFFFFFFF5); // STD_OUTPUT_HANDLE (-11)
        si.h_std_error = GetStdHandle(0xFFFFFFF4); // STD_ERROR_HANDLE (-12)
    }

    let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
    let success = unsafe {
        CreateProcessW(
            std::ptr::null(),
            cmd_wide.as_mut_ptr(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            1, // bInheritHandles = TRUE
            0,
            std::ptr::null_mut(),
            std::ptr::null(),
            &si,
            &mut pi,
        )
    };

    if success == 0 {
        eprintln!("rustc_wrapper: CreateProcessW failed");
        std::process::exit(1);
    }

    unsafe {
        WaitForSingleObject(pi.h_process, 0xFFFFFFFF);
        let mut exit_code: u32 = 0;
        GetExitCodeProcess(pi.h_process, &mut exit_code);
        std::process::exit(exit_code as i32);
    }
}
