package com.demo.wrap;

/**
 * 通用返回
 */
public class ApiResult<T> {

    /** 状态码 */
    private int code;

    /** 数据 */
    private T data;
}
