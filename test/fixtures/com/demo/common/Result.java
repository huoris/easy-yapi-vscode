package com.demo.common;

public class Result<T> {
    /** 状态码 */
    private int code;
    /** 提示信息 */
    private String msg;
    /** 数据 */
    private T data;
}
